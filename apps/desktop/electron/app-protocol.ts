export interface AppProtocolConfig {
  protocol: string
  acceptedSchemes: string[]
}

/** Resolve the product's OS protocol and the scheme set accepted by its process. */
export function appProtocolConfig(spqr: boolean, devServer: boolean): AppProtocolConfig {
  const productScheme = spqr ? 'spqr' : 'hermes'

  return {
    protocol: devServer ? `${productScheme}-dev` : productScheme,
    acceptedSchemes: devServer ? [`${productScheme}-dev`, productScheme] : [productScheme]
  }
}
