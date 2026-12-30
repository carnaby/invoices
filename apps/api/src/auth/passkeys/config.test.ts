import { describe, expect, it } from 'vitest';
import { webauthnConfig } from './config';

describe('webauthnConfig', () => {
  it('drops a trailing slash and keeps the port in the origin only', () => {
    expect(webauthnConfig('http://localhost:3000/')).toEqual({ rpId: 'localhost', origin: 'http://localhost:3000' });
  });
  it('drops a path', () => {
    expect(webauthnConfig('https://app.example.com/x')).toEqual({ rpId: 'app.example.com', origin: 'https://app.example.com' });
  });
});
