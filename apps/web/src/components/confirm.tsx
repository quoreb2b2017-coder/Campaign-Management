'use client';

import { useState } from 'react';
import { Button } from './ui/button';
import { Dialog, DialogContent } from './ui/dialog';
import { Field, Textarea } from './ui/form';

/** Confirmation with an optional or required reason (pause, reject, cancel…). */
export function ConfirmDialog({ open, onOpenChange, title, description, confirmLabel = 'Confirm', danger, reason, onConfirm, loading, children }: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  title: string;
  description?: string;
  confirmLabel?: string;
  danger?: boolean;
  reason?: 'required' | 'optional';
  onConfirm: (reason?: string) => void;
  loading?: boolean;
  children?: React.ReactNode;
}) {
  const [text, setText] = useState('');
  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) setText(''); onOpenChange(v); }}>
      <DialogContent
        title={title}
        description={description}
        footer={
          <>
            <Button variant="secondary" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button variant={danger ? 'danger' : 'primary'} loading={loading} disabled={reason === 'required' && !text.trim()} onClick={() => onConfirm(text.trim() || undefined)}>{confirmLabel}</Button>
          </>
        }
      >
        {children && <div className="mb-4">{children}</div>}
        {reason ? (
          <Field label="Reason" required={reason === 'required'} hint="Saved to the campaign history and audit log.">
            <Textarea value={text} onChange={(e) => setText(e.target.value)} autoFocus />
          </Field>
        ) : (
          <p className="text-sm text-slate-600">This action is recorded in the audit log.</p>
        )}
      </DialogContent>
    </Dialog>
  );
}
