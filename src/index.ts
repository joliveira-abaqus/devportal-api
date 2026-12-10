import { env } from './config/env';
import app from './app';

app.listen(env.PORT, () => {
  console.info(`devportal-api rodando na porta ${env.PORT}`);
  console.info(`Ambiente: ${env.NODE_ENV}`);
});
