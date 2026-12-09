import { Body, Controller, ForbiddenException, Get, HttpCode, Inject, Module, Param, ParseIntPipe, ParseUUIDPipe, Post, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { documentUploadSchema, SENSITIVE_DOCUMENT_CATEGORIES } from '@leadsmatics/contracts';
import { campaigns, Database, documents, documentVersions, users } from '@leadsmatics/db';
import { and, desc, eq, sql } from 'drizzle-orm';
import type { Response } from 'express';
import path from 'node:path';
import { uuidv7 } from 'uuidv7';
import { z } from 'zod';
import { config } from '../config';
import { can, CurrentUser, RequestUser, RequirePermissions } from '../common/auth';
import { loadCampaign } from '../common/campaign-helpers';
import { DB, rows } from '../common/db';
import { AppError, notFound, ZodPipe } from '../common/http';
import { campaignScopeSql } from '../common/scope';
import { audit, campaignEvent, sha256, StorageService } from '../common/services';

const ALLOWED_EXT = new Set(['xlsx', 'xls', 'csv', 'pdf', 'docx', 'doc', 'pptx', 'ppt', 'txt', 'png', 'jpg', 'jpeg', 'zip', 'msg', 'eml']);

export const uploadOptions = { limits: { fileSize: config.maxUploadMb * 1024 * 1024 } };

function checkFile(file: Express.Multer.File | undefined) {
  if (!file) throw new AppError('NO_FILE', 'Attach a file');
  const ext = path.extname(file.originalname).slice(1).toLowerCase();
  if (!ALLOWED_EXT.has(ext)) throw new AppError('FILE_TYPE', `.${ext} files are not accepted`);
  // Reject files that claim to be documents but are executables.
  if (file.buffer.subarray(0, 2).toString('latin1') === 'MZ' || file.buffer.subarray(1, 4).toString('latin1') === 'ELF') {
    throw new AppError('FILE_TYPE', 'Executable content is not accepted');
  }
  return ext;
}

const uploadBody = documentUploadSchema.extend({ campaignId: z.string().uuid() });

@Controller('documents')
export class DocumentsController {
  constructor(
    @Inject(DB) private db: Database,
    private storage: StorageService,
  ) {}

  @Get()
  @RequirePermissions('documents.view')
  async list(@CurrentUser() me: RequestUser, @Query('campaignId') campaignId?: string, @Query('category') category?: string) {
    const conds = [sql`d.tenant_id = ${me.tenantId}`, sql`exists (select 1 from campaigns c where c.id = d.campaign_id and ${campaignScopeSql(me)})`];
    if (campaignId) conds.push(sql`d.campaign_id = ${campaignId}`);
    if (category) conds.push(sql`d.category = ${category}`);
    if (!can(me, 'documents.sensitive')) conds.push(sql`not d.is_sensitive`);
    return rows(
      this.db,
      sql`select d.id, d.title, d.category, d.is_sensitive "isSensitive", d.current_version "currentVersion", d.expires_on "expiresOn", d.created_at "createdAt",
            c.id "campaignId", c.code "campaignCode", c.name "campaignName", v.file_name "fileName", v.size_bytes "sizeBytes", v.approval_status "approvalStatus",
            v.created_at "uploadedAt", u.full_name "uploadedBy"
          from documents d join campaigns c on c.id = d.campaign_id
          join document_versions v on v.document_id = d.id and v.version_no = d.current_version
          left join users u on u.id = v.uploaded_by
          where ${sql.join(conds, sql` and `)} order by v.created_at desc limit 500`,
    );
  }

  @Get(':id')
  @RequirePermissions('documents.view')
  async get(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    const d = await this.loadDoc(me, id);
    const versions = await this.db
      .select({ versionNo: documentVersions.versionNo, fileName: documentVersions.fileName, sizeBytes: documentVersions.sizeBytes, mimeType: documentVersions.mimeType, sha256: documentVersions.sha256, approvalStatus: documentVersions.approvalStatus, uploadedAt: documentVersions.uploadedAt, uploadedBy: users.fullName })
      .from(documentVersions)
      .leftJoin(users, eq(users.id, documentVersions.uploadedBy))
      .where(eq(documentVersions.documentId, id))
      .orderBy(desc(documentVersions.versionNo));
    return { ...d, versions };
  }

  @Post()
  @RequirePermissions('documents.manage')
  @UseInterceptors(FileInterceptor('file', uploadOptions))
  async upload(@CurrentUser() me: RequestUser, @UploadedFile() file: Express.Multer.File, @Body(new ZodPipe(uploadBody)) body: z.infer<typeof uploadBody>) {
    const ext = checkFile(file);
    const c = await loadCampaign(this.db, me, body.campaignId);
    const isSensitive = SENSITIVE_DOCUMENT_CATEGORIES.includes(body.category);
    if (isSensitive && !can(me, 'documents.sensitive')) throw new ForbiddenException('You cannot upload contracts or SOWs');
    const key = this.storage.newKey(me, 'documents', ext);
    await this.storage.put(key, file.buffer, file.mimetype);
    const id = uuidv7();
    await this.db.transaction(async (tx) => {
      await tx.insert(documents).values({ id, tenantId: me.tenantId, campaignId: c.id, clientId: c.clientId, category: body.category, title: body.title, isSensitive, expiresOn: body.expiresOn ?? null, createdBy: me.id });
      await tx.insert(documentVersions).values({ id: uuidv7(), documentId: id, versionNo: 1, fileKey: key, fileName: file.originalname.slice(0, 200), mimeType: file.mimetype, sizeBytes: file.size, sha256: sha256(file.buffer), uploadedBy: me.id });
      await campaignEvent(tx, { tenantId: me.tenantId, campaignId: c.id, actorId: me.id, type: 'document_uploaded', note: `${body.title} (${body.category.replace(/_/g, ' ')})` });
      await audit(tx, { tenantId: me.tenantId, actorId: me.id, action: 'document.upload', entityType: 'document', entityId: id, summary: `${body.title} v1 on ${c.code}` });
    });
    return { id };
  }

  /** Replacing a document adds a version; earlier versions are never overwritten. */
  @Post(':id/versions')
  @RequirePermissions('documents.manage')
  @UseInterceptors(FileInterceptor('file', uploadOptions))
  async newVersion(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string, @UploadedFile() file: Express.Multer.File) {
    const ext = checkFile(file);
    const d = await this.loadDoc(me, id);
    const key = this.storage.newKey(me, 'documents', ext);
    await this.storage.put(key, file.buffer, file.mimetype);
    const versionNo = d.currentVersion + 1;
    await this.db.transaction(async (tx) => {
      await tx.insert(documentVersions).values({ id: uuidv7(), documentId: id, versionNo, fileKey: key, fileName: file.originalname.slice(0, 200), mimeType: file.mimetype, sizeBytes: file.size, sha256: sha256(file.buffer), uploadedBy: me.id });
      await tx.update(documents).set({ currentVersion: versionNo }).where(eq(documents.id, id));
      await audit(tx, { tenantId: me.tenantId, actorId: me.id, action: 'document.version', entityType: 'document', entityId: id, summary: `${d.title} v${versionNo}` });
    });
    return { versionNo };
  }

  @Post(':id/versions/:v/approve')
  @HttpCode(200)
  @RequirePermissions('documents.manage')
  async approve(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Param('v', ParseIntPipe) v: number) {
    const d = await this.loadDoc(me, id);
    await this.db.update(documentVersions).set({ approvalStatus: 'approved' }).where(and(eq(documentVersions.documentId, id), eq(documentVersions.versionNo, v)));
    await audit(this.db, { tenantId: me.tenantId, actorId: me.id, action: 'document.approve', entityType: 'document', entityId: id, summary: `${d.title} v${v} approved` });
    return { ok: true };
  }

  @Get(':id/versions/:v/download')
  @RequirePermissions('documents.view')
  async download(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Param('v', ParseIntPipe) v: number, @Res() res: Response) {
    const d = await this.loadDoc(me, id);
    const ver = (await this.db.select().from(documentVersions).where(and(eq(documentVersions.documentId, id), eq(documentVersions.versionNo, v))))[0];
    if (!ver) throw notFound('Version');
    const buf = await this.storage.get(ver.fileKey);
    await audit(this.db, { tenantId: me.tenantId, actorId: me.id, action: 'document.download', entityType: 'document', entityId: id, summary: `${d.title} v${v}` });
    res.setHeader('Content-Type', ver.mimeType || 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(ver.fileName)}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(buf);
  }

  private async loadDoc(me: RequestUser, id: string) {
    const d = (await this.db.select().from(documents).where(and(eq(documents.id, id), eq(documents.tenantId, me.tenantId))))[0];
    if (!d) throw notFound('Document');
    if (d.isSensitive && !can(me, 'documents.sensitive')) throw new ForbiddenException('This document is restricted');
    if (d.campaignId) await loadCampaign(this.db, me, d.campaignId);
    return d;
  }
}

@Module({ controllers: [DocumentsController], providers: [StorageService] })
export class DocumentsModule {}

