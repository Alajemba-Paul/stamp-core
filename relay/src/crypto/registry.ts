import type {
  CryptoRegistryCapabilities,
  EncAlg,
  EncryptionAdapter,
  EncValidationResult,
  SigAlg,
  SignatureAdapter,
  SignatureVerifyResult,
} from "./types";

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

// ---------------------------------------------------------------------------
// Active Classical Adapters (Default Zero-Dependency Fast Path)
// ---------------------------------------------------------------------------

export const ed25519Adapter: SignatureAdapter = {
  alg: "ed25519",
  standard: "RFC 8032",
  status: "active",
  publicKeyBytes: 32,
  signatureBytes: 64,
  async verify(
    message: Uint8Array,
    signature: Uint8Array,
    publicKey: Uint8Array
  ): Promise<SignatureVerifyResult> {
    if (publicKey.byteLength !== 32 || signature.byteLength !== 64) {
      return {
        ok: false,
        status: 403,
        errorCode: "invalid_signature",
        error: `Ed25519 expects 32-byte public key and 64-byte signature (got ${publicKey.byteLength}B / ${signature.byteLength}B).`,
      };
    }
    const key = await crypto.subtle.importKey(
      "raw",
      toArrayBuffer(publicKey),
      { name: "Ed25519" },
      false,
      ["verify"]
    );
    const valid = await crypto.subtle.verify(
      "Ed25519",
      key,
      toArrayBuffer(signature),
      toArrayBuffer(message)
    );
    if (!valid) {
      return {
        ok: false,
        status: 403,
        errorCode: "invalid_signature",
        error: "Invalid cryptographic signature.",
      };
    }
    return { ok: true };
  },
};

export const x25519Aes256GcmAdapter: EncryptionAdapter = {
  alg: "x25519-aes256gcm",
  standard: "RFC 7748 + AES-256-GCM",
  status: "active",
  publicKeyBytes: 32,
  validateEnvelopeParams({ ephemeralPubkeyBytes, ciphertextBytes }): EncValidationResult {
    if (ephemeralPubkeyBytes && ephemeralPubkeyBytes.byteLength !== 32) {
      return {
        ok: false,
        status: 400,
        errorCode: "invalid_ephemeral_pubkey",
        error: `x25519-aes256gcm expects 32-byte ephemeral_pubkey (got ${ephemeralPubkeyBytes.byteLength}B).`,
      };
    }
    if (ciphertextBytes.byteLength === 0) {
      return {
        ok: false,
        status: 400,
        errorCode: "invalid_ciphertext",
        error: "Ciphertext cannot be empty.",
      };
    }
    return { ok: true };
  },
};

// ---------------------------------------------------------------------------
// Post-Quantum Adapter Stubs (Strict FIPS 204 / FIPS 203 Length Checks)
// Kept zero-dependency to preserve lean Cloudflare Worker bundle size.
// Drop in pure-JS/WASM verifier implementations here when PQ flag is enabled.
// ---------------------------------------------------------------------------

/** FIPS 204 ML-DSA-65 parameter sizes */
const ML_DSA_65_PUBKEY_BYTES = 1952;
const ML_DSA_65_SIGNATURE_BYTES = 3309;

export const mlDsa65Adapter: SignatureAdapter = {
  alg: "ml-dsa-65",
  standard: "FIPS 204",
  status: "pq_feature_disabled",
  publicKeyBytes: ML_DSA_65_PUBKEY_BYTES,
  signatureBytes: ML_DSA_65_SIGNATURE_BYTES,
  async verify(
    _message: Uint8Array,
    signature: Uint8Array,
    publicKey: Uint8Array
  ): Promise<SignatureVerifyResult> {
    if (
      publicKey.byteLength !== ML_DSA_65_PUBKEY_BYTES ||
      signature.byteLength !== ML_DSA_65_SIGNATURE_BYTES
    ) {
      return {
        ok: false,
        status: 400,
        errorCode: "invalid_pq_parameters",
        error: `ML-DSA-65 (FIPS 204) expects ${ML_DSA_65_PUBKEY_BYTES}B public key and ${ML_DSA_65_SIGNATURE_BYTES}B signature (got ${publicKey.byteLength}B / ${signature.byteLength}B).`,
      };
    }
    return {
      ok: false,
      status: 501,
      errorCode: "pq_feature_disabled",
      error: "ML-DSA-65 (FIPS 204) adapter is registered but disabled on this relay build (use ed25519).",
    };
  },
};

/** FIPS 203 ML-KEM-768 parameter sizes */
const ML_KEM_768_ENCAPSULATED_KEY_BYTES = 1088;

function createMlKem768Adapter(alg: "ml-kem-768" | "ml-kem-768-aes256gcm"): EncryptionAdapter {
  return {
    alg,
    standard: "FIPS 203",
    status: "pq_feature_disabled",
    encapsulatedKeyBytes: ML_KEM_768_ENCAPSULATED_KEY_BYTES,
    validateEnvelopeParams({ encapsulatedKeyBytes }): EncValidationResult {
      if (
        !encapsulatedKeyBytes ||
        encapsulatedKeyBytes.byteLength !== ML_KEM_768_ENCAPSULATED_KEY_BYTES
      ) {
        return {
          ok: false,
          status: 400,
          errorCode: "invalid_pq_parameters",
          error: `${alg} (FIPS 203) expects ${ML_KEM_768_ENCAPSULATED_KEY_BYTES}B encapsulated_key (got ${encapsulatedKeyBytes?.byteLength ?? 0}B).`,
        };
      }
      return {
        ok: false,
        status: 501,
        errorCode: "pq_feature_disabled",
        error: `${alg} (FIPS 203) adapter is registered but disabled on this relay build (use x25519-aes256gcm).`,
      };
    },
  };
}

export const mlKem768Adapter: EncryptionAdapter = createMlKem768Adapter("ml-kem-768");
export const mlKem768Aes256GcmAdapter: EncryptionAdapter =
  createMlKem768Adapter("ml-kem-768-aes256gcm");

// ---------------------------------------------------------------------------
// Pluggable Registry
// ---------------------------------------------------------------------------

export const SIGNATURE_ADAPTER_REGISTRY: Record<SigAlg, SignatureAdapter> = {
  ed25519: ed25519Adapter,
  "ml-dsa-65": mlDsa65Adapter,
};

export const ENCRYPTION_ADAPTER_REGISTRY: Record<EncAlg, EncryptionAdapter> = {
  "x25519-aes256gcm": x25519Aes256GcmAdapter,
  "ml-kem-768": mlKem768Adapter,
  "ml-kem-768-aes256gcm": mlKem768Aes256GcmAdapter,
};

export function listSupportedSigAlgs(): SigAlg[] {
  return Object.keys(SIGNATURE_ADAPTER_REGISTRY) as SigAlg[];
}

export function listSupportedEncAlgs(): EncAlg[] {
  return Object.keys(ENCRYPTION_ADAPTER_REGISTRY) as EncAlg[];
}

export function isSupportedSigAlg(value: string): value is SigAlg {
  return value in SIGNATURE_ADAPTER_REGISTRY;
}

export function isSupportedEncAlg(value: string): value is EncAlg {
  return value in ENCRYPTION_ADAPTER_REGISTRY;
}

export function getSignatureAdapter(alg: SigAlg): SignatureAdapter | undefined {
  return SIGNATURE_ADAPTER_REGISTRY[alg];
}

export function getEncryptionAdapter(alg: EncAlg): EncryptionAdapter | undefined {
  return ENCRYPTION_ADAPTER_REGISTRY[alg];
}

export function getCryptoRegistryCapabilities(): CryptoRegistryCapabilities {
  const sigAlgs = listSupportedSigAlgs();
  const encAlgs = listSupportedEncAlgs();

  const pqSig: CryptoRegistryCapabilities["pq_adapters"]["sig"] = {};
  for (const alg of sigAlgs) {
    const adapter = SIGNATURE_ADAPTER_REGISTRY[alg];
    if (adapter.status !== "active") {
      pqSig[alg] = {
        standard: adapter.standard,
        status: adapter.status,
        public_key_bytes: adapter.publicKeyBytes,
        signature_bytes: adapter.signatureBytes,
      };
    }
  }

  const pqEnc: CryptoRegistryCapabilities["pq_adapters"]["enc"] = {};
  for (const alg of encAlgs) {
    const adapter = ENCRYPTION_ADAPTER_REGISTRY[alg];
    if (adapter.status !== "active") {
      pqEnc[alg] = {
        standard: adapter.standard,
        status: adapter.status,
        encapsulated_key_bytes: adapter.encapsulatedKeyBytes,
      };
    }
  }

  return {
    supported_sig_algs: sigAlgs,
    active_sig_algs: sigAlgs.filter(
      (alg) => SIGNATURE_ADAPTER_REGISTRY[alg].status === "active"
    ),
    supported_enc_algs: encAlgs,
    active_enc_algs: encAlgs.filter(
      (alg) => ENCRYPTION_ADAPTER_REGISTRY[alg].status === "active"
    ),
    pq_adapters: {
      sig: pqSig,
      enc: pqEnc,
    },
  };
}
