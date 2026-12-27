export type SigAlg = "ed25519" | "ml-dsa-65";
export type EncAlg = "x25519-aes256gcm" | "ml-kem-768" | "ml-kem-768-aes256gcm";

export type AdapterStatus = "active" | "pq_feature_disabled";

export interface SignatureVerifyResult {
  ok: boolean;
  status?: number;
  errorCode?: string;
  error?: string;
}

export interface EncValidationResult {
  ok: boolean;
  status?: number;
  errorCode?: string;
  error?: string;
}

export interface SignatureAdapter {
  readonly alg: SigAlg;
  readonly standard: string;
  readonly status: AdapterStatus;
  readonly publicKeyBytes: number;
  readonly signatureBytes: number;
  verify(
    message: Uint8Array,
    signature: Uint8Array,
    publicKey: Uint8Array
  ): Promise<SignatureVerifyResult>;
}

export interface EncryptionAdapter {
  readonly alg: EncAlg;
  readonly standard: string;
  readonly status: AdapterStatus;
  readonly publicKeyBytes?: number;
  readonly encapsulatedKeyBytes?: number;
  validateEnvelopeParams(params: {
    ephemeralPubkeyBytes?: Uint8Array;
    encapsulatedKeyBytes?: Uint8Array;
    ciphertextBytes: Uint8Array;
  }): EncValidationResult;
}

export interface CryptoRegistryCapabilities {
  supported_sig_algs: SigAlg[];
  active_sig_algs: SigAlg[];
  supported_enc_algs: EncAlg[];
  active_enc_algs: EncAlg[];
  pq_adapters: {
    sig: Record<string, { standard: string; status: AdapterStatus; public_key_bytes: number; signature_bytes: number }>;
    enc: Record<string, { standard: string; status: AdapterStatus; encapsulated_key_bytes?: number }>;
  };
}
