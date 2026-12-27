import {
  createPublicClient,
  createWalletClient,
  decodeFunctionResult,
  encodeFunctionData,
  http,
  parseSignature,
  serializeSignature,
  verifyTypedData,
  type Address,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { base, baseSepolia } from "viem/chains";

export const DEFAULT_BASE_SEPOLIA_USDC: Address =
  "0x036CbD53842c5426634e7929541eC2318f3dCF7e";
export const DEFAULT_BASE_MAINNET_USDC: Address =
  "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";

export const EIP3009_DOMAIN_NAME = "USDC";
export const EIP3009_DOMAIN_VERSION = "2";

export const EIP3009_TYPES = {
  TransferWithAuthorization: [
    { name: "from", type: "address" },
    { name: "to", type: "address" },
    { name: "value", type: "uint256" },
    { name: "validAfter", type: "uint256" },
    { name: "validBefore", type: "uint256" },
    { name: "nonce", type: "bytes32" },
  ],
} as const;

export const USDC_EIP3009_ABI = [
  {
    type: "function",
    name: "authorizationState",
    stateMutability: "view",
    inputs: [
      { name: "authorizer", type: "address" },
      { name: "nonce", type: "bytes32" },
    ],
    outputs: [{ name: "", type: "bool" }],
  },
  {
    type: "function",
    name: "transferWithAuthorization",
    stateMutability: "nonpayable",
    inputs: [
      { name: "from", type: "address" },
      { name: "to", type: "address" },
      { name: "value", type: "uint256" },
      { name: "validAfter", type: "uint256" },
      { name: "validBefore", type: "uint256" },
      { name: "nonce", type: "bytes32" },
      { name: "v", type: "uint8" },
      { name: "r", type: "bytes32" },
      { name: "s", type: "bytes32" },
    ],
    outputs: [],
  },
] as const;

export interface Eip3009Authorization {
  from: Address;
  to: Address;
  value: bigint;
  validAfter: bigint;
  validBefore: bigint;
  nonce: Hex;
}

export interface ParsedEip3009Signature {
  v: number;
  r: Hex;
  s: Hex;
  signature: Hex;
}

export interface Eip3009Domain {
  name: string;
  version: string;
  chainId: number;
  verifyingContract: Address;
}

const BYTES32_HEX = /^0x[0-9a-fA-F]{64}$/;
const FULL_SIG_HEX = /^0x[0-9a-fA-F]{130}$/;

export function getChainForNetwork(network: string) {
  return network === "eip155:8453" ? base : baseSepolia;
}

export function getUsdcContractForNetwork(
  network: string,
  override?: string
): Address {
  if (override && /^0x[0-9a-fA-F]{40}$/.test(override.trim())) {
    return override.trim() as Address;
  }
  return network === "eip155:8453"
    ? DEFAULT_BASE_MAINNET_USDC
    : DEFAULT_BASE_SEPOLIA_USDC;
}

export function buildEip3009Domain(
  network: string,
  tokenContract: Address
): Eip3009Domain {
  const chain = getChainForNetwork(network);
  return {
    name: EIP3009_DOMAIN_NAME,
    version: EIP3009_DOMAIN_VERSION,
    chainId: chain.id,
    verifyingContract: tokenContract,
  };
}

/**
 * Normalizes either a 65-byte compact hex signature (`0x...`, length 132) or explicit
 * `(v, r, s)` components into `{ v, r, s, signature }`.
 */
export function parseEip3009Signature(input: {
  signature?: unknown;
  v?: unknown;
  r?: unknown;
  s?: unknown;
}):
  | { ok: true; sig: ParsedEip3009Signature }
  | { ok: false; error: string } {
  if (
    typeof input.r === "string" &&
    typeof input.s === "string" &&
    input.v !== undefined &&
    input.v !== null
  ) {
    if (!BYTES32_HEX.test(input.r) || !BYTES32_HEX.test(input.s)) {
      return {
        ok: false,
        error: "Invalid EIP-3009 'r' or 's' (expected 32-byte 0x-prefixed hex).",
      };
    }
    const rawV = Number(input.v);
    if (rawV !== 27 && rawV !== 28 && rawV !== 0 && rawV !== 1) {
      return {
        ok: false,
        error: "Invalid EIP-3009 'v' (expected 27, 28, 0, or 1).",
      };
    }
    const v = rawV < 27 ? rawV + 27 : rawV;
    const r = input.r.toLowerCase() as Hex;
    const s = input.s.toLowerCase() as Hex;
    const signature = serializeSignature({ r, s, v: BigInt(v) });
    return { ok: true, sig: { v, r, s, signature } };
  }

  if (typeof input.signature === "string" && FULL_SIG_HEX.test(input.signature)) {
    try {
      const parsed = parseSignature(input.signature as Hex);
      const rawV = Number(parsed.v ?? (parsed.yParity === 1 ? 28 : 27));
      const v = rawV < 27 ? rawV + 27 : rawV;
      if (v !== 27 && v !== 28) {
        return { ok: false, error: "Invalid EIP-3009 signature recovery id (v)." };
      }
      const r = parsed.r.toLowerCase() as Hex;
      const s = parsed.s.toLowerCase() as Hex;
      const signature = serializeSignature({ r, s, v: BigInt(v) });
      return { ok: true, sig: { v, r, s, signature } };
    } catch {
      return { ok: false, error: "Failed to parse EIP-3009 signature hex." };
    }
  }

  return {
    ok: false,
    error:
      "Missing or invalid EIP-3009 signature (expected 65-byte 0x hex 'signature' or 'v', 'r', 's').",
  };
}

/**
 * Verifies an EIP-712 typed-data signature for USDC EIP-3009 `TransferWithAuthorization`.
 */
export async function verifyTransferWithAuthorizationSignature(
  auth: Eip3009Authorization,
  signature: Hex,
  domain: Eip3009Domain
): Promise<boolean> {
  try {
    return await verifyTypedData({
      address: auth.from,
      domain,
      types: EIP3009_TYPES,
      primaryType: "TransferWithAuthorization",
      message: {
        from: auth.from,
        to: auth.to,
        value: auth.value,
        validAfter: auth.validAfter,
        validBefore: auth.validBefore,
        nonce: auth.nonce,
      },
      signature,
    });
  } catch {
    return false;
  }
}

/**
 * Checks `authorizationState(address authorizer, bytes32 nonce)` on-chain via JSON-RPC `eth_call`.
 */
export async function checkAuthorizationStateOnChain(
  rpcUrl: string,
  tokenContract: Address,
  from: Address,
  nonce: Hex
): Promise<
  | { ok: true; used: boolean }
  | { ok: false; definitiveRevert: boolean; error: string }
> {
  const data = encodeFunctionData({
    abi: USDC_EIP3009_ABI,
    functionName: "authorizationState",
    args: [from, nonce],
  });

  try {
    const rpcResp = await fetch(rpcUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "eth_call",
        params: [{ to: tokenContract, data }, "latest"],
      }),
    });

    if (!rpcResp.ok) {
      return {
        ok: false,
        definitiveRevert: false,
        error: `RPC authorizationState HTTP ${rpcResp.status}`,
      };
    }

    const rpcJson = (await rpcResp.json()) as {
      result?: string;
      error?: { message?: string };
    };

    if (rpcJson.error) {
      return {
        ok: false,
        definitiveRevert: false,
        error:
          rpcJson.error.message ??
          "RPC error while reading authorizationState(from, nonce).",
      };
    }

    if (!rpcJson.result || rpcJson.result === "0x") {
      return {
        ok: false,
        definitiveRevert: false,
        error: "Empty result from authorizationState(from, nonce).",
      };
    }

    const used = decodeFunctionResult({
      abi: USDC_EIP3009_ABI,
      functionName: "authorizationState",
      data: rpcJson.result as Hex,
    });

    return { ok: true, used: Boolean(used) };
  } catch (err) {
    return {
      ok: false,
      definitiveRevert: false,
      error: `RPC unreachable during authorizationState check: ${
        err instanceof Error ? err.message : String(err)
      }`,
    };
  }
}

/**
 * Mandatory on-chain settlement executor using `RELAY_FACILITATOR_PRIVATE_KEY`.
 * Submits `transferWithAuthorization(from, to, value, validAfter, validBefore, nonce, v, r, s)`,
 * waits for the mined receipt (`status === "success"`), and re-verifies
 * `authorizationState(from, nonce) === true` on-chain before returning `ok: true`.
 */
export async function submitTransferWithAuthorizationOnChain(params: {
  rpcUrl: string;
  network: string;
  tokenContract: Address;
  facilitatorPrivateKey: Hex;
  auth: Eip3009Authorization;
  sig: ParsedEip3009Signature;
}): Promise<
  | { ok: true; txHash: Hex }
  | { ok: false; definitiveRevert: boolean; error: string }
> {
  try {
    const chain = getChainForNetwork(params.network);
    const account = privateKeyToAccount(params.facilitatorPrivateKey);
    const transport = http(params.rpcUrl);
    const publicClient = createPublicClient({ chain, transport });
    const walletClient = createWalletClient({ account, chain, transport });

    const { request } = await publicClient.simulateContract({
      address: params.tokenContract,
      abi: USDC_EIP3009_ABI,
      functionName: "transferWithAuthorization",
      args: [
        params.auth.from,
        params.auth.to,
        params.auth.value,
        params.auth.validAfter,
        params.auth.validBefore,
        params.auth.nonce,
        params.sig.v,
        params.sig.r,
        params.sig.s,
      ],
      account,
    });

    const txHash = await walletClient.writeContract(request);
    const receipt = await publicClient.waitForTransactionReceipt({
      hash: txHash,
      confirmations: 1,
    });

    if (receipt.status !== "success") {
      return {
        ok: false,
        definitiveRevert: true,
        error: `transferWithAuthorization reverted on-chain (tx: ${txHash}).`,
      };
    }

    const postState = await checkAuthorizationStateOnChain(
      params.rpcUrl,
      params.tokenContract,
      params.auth.from,
      params.auth.nonce
    );
    if (!postState.ok) {
      return {
        ok: false,
        definitiveRevert: false,
        error: `Post-settlement authorizationState check failed: ${postState.error}`,
      };
    }
    if (!postState.used) {
      return {
        ok: false,
        definitiveRevert: true,
        error: `Post-settlement authorizationState(from, nonce) is still false after receipt ${txHash}.`,
      };
    }

    return { ok: true, txHash };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const isRevert = /revert|insufficient|expired|invalid signature|authorization is used|already used/i.test(
      msg
    );
    return {
      ok: false,
      definitiveRevert: isRevert,
      error: `transferWithAuthorization failed: ${msg}`,
    };
  }
}
