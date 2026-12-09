// Vercel entry point for the Leadsmatics API: every request is rewritten here (see vercel.json).
// The Nest app is built once per function instance and reused across requests.
const { createApp } = require('../dist/bootstrap');

let ready = null;

function handler() {
  if (!ready) {
    ready = createApp()
      .then(async (app) => {
        await app.init();
        return app.getHttpAdapter().getInstance();
      })
      .catch((e) => {
        ready = null; // try again on the next request
        throw e;
      });
  }
  return ready;
}

module.exports = async (req, res) => {
  const app = await handler();
  return app(req, res);
};
