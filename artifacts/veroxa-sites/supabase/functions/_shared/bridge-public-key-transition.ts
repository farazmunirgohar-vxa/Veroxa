type BridgeTransitionObservation = {
  event: "veroxa_bridge_key_transition";
  configuredKeyCount: number;
  distinctKeys: boolean;
  verifiedCount: number;
  threwCount: number;
  accepted: boolean;
};

function observeBridgeTransition(observation: BridgeTransitionObservation): void {
  console.info(
    "veroxa_bridge_key_transition",
    JSON.stringify(observation),
  );
}

export async function verifyExactBridgePublicKeyTransition(
  publicKeys: readonly string[],
  verify: (publicKeyBase64: string) => Promise<boolean>,
): Promise<boolean> {
  const distinctKeys = publicKeys.length === 2 && publicKeys[0] !== publicKeys[1];
  if (!distinctKeys) {
    observeBridgeTransition({
      event: "veroxa_bridge_key_transition",
      configuredKeyCount: publicKeys.length,
      distinctKeys,
      verifiedCount: 0,
      threwCount: 0,
      accepted: false,
    });
    return false;
  }

  const results = await Promise.all(publicKeys.map(async (publicKey) => {
    try {
      return { verified: await verify(publicKey) === true, threw: false };
    } catch {
      return { verified: false, threw: true };
    }
  }));
  const verifiedCount = results.filter((result) => result.verified).length;
  const threwCount = results.filter((result) => result.threw).length;
  const accepted = verifiedCount === 1;
  observeBridgeTransition({
    event: "veroxa_bridge_key_transition",
    configuredKeyCount: publicKeys.length,
    distinctKeys,
    verifiedCount,
    threwCount,
    accepted,
  });
  return accepted;
}
