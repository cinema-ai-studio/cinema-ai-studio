import app, { bootstrap } from './app.js';

const PORT = Number(process.env.PORT || 8080);

bootstrap()
  .then((driver) => {
    app.listen(PORT, '0.0.0.0', () => {
      console.log(`CINEMA AI STUDIO listening on :${PORT} (db=${driver})`);
    });
  })
  .catch((err) => {
    console.error('Fatal startup error', err);
    process.exit(1);
  });
