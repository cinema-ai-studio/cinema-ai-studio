import serverless from 'serverless-http';
import app, { bootstrap } from '../../server/app.js';

const inner = serverless(app);
const PREFIX = '/.netlify/functions/api';

export async function handler(event, context) {
  await bootstrap();
  if (event.path && event.path.startsWith(PREFIX)) {
    event.path = '/api' + event.path.slice(PREFIX.length);
  }
  return inner(event, context);
}
