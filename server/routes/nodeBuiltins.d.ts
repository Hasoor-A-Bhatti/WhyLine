// Minimal ambient type declarations for Node built-in modules used by WhyLine
// server routes so server type-checking passes with zero external @types/node dependency.

declare module 'node:crypto' {
  export interface Sign {
    update(data: string | Uint8Array, inputEncoding?: 'utf8' | 'ascii' | 'latin1'): Sign;
    end(): void;
    sign(privateKey: string): Uint8Array;
    sign(privateKey: string, outputEncoding: 'base64' | 'base64url' | 'hex'): string;
  }

  export interface Hash {
    update(data: string | Uint8Array, inputEncoding?: 'utf8' | 'ascii' | 'latin1'): Hash;
    digest(encoding: 'hex' | 'base64' | 'base64url'): string;
  }

  export interface Verify {
    update(data: string | Uint8Array, inputEncoding?: 'utf8' | 'ascii' | 'latin1'): Verify;
    end(): void;
    verify(publicKey: unknown, signature: string, signatureFormat: 'base64' | 'base64url' | 'hex'): boolean;
  }

  export function createSign(algorithm: string): Sign;
  export function createHash(algorithm: string): Hash;
  export function createPublicKey(input: { key: Record<string, unknown>; format: 'jwk' }): unknown;
  export function createVerify(algorithm: string): Verify;
}

declare module 'node:fs' {
  export function existsSync(path: string): boolean;
  export function readFileSync(path: string, encoding: 'utf8' | 'utf-8'): string;
}

declare module 'node:path' {
  export function resolve(...paths: string[]): string;
}
