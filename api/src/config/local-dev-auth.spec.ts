import { AppConfigService } from './app-config.service';

describe('acceso local sin Google', () => {
  const env = { ...process.env };
  afterEach(() => {
    process.env = { ...env };
  });

  it.each([
    ['1', 'development', 'http://localhost:5173', true],
    ['', 'development', 'http://localhost:5173', false],
    ['1', 'production', 'http://localhost:5173', false],
    ['1', '', 'https://whatsapp.mali.pe', false],
    ['1', '', 'http://localhost.mali.pe', false],
  ])('LOCAL_DEV_AUTH=%s NODE_ENV=%s %s → %s', (flag, nodeEnv, url, open) => {
    Object.assign(process.env, {
      LOCAL_DEV_AUTH: flag,
      NODE_ENV: nodeEnv,
      APP_BASE_URL: url,
    });
    expect(new AppConfigService().localDevAuth).toBe(open);
  });
});
