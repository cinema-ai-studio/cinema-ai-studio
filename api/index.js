import app, { bootstrap } from '../server/app.js';

export default async function handler(req, res) {
  await bootstrap();
  return app(req, res);
}
