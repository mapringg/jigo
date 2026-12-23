export interface ReservePortsOptions {
  store?: string;
}

export function reservePorts<Name extends string>(
  starts: Readonly<Record<Name, number>>,
  options?: ReservePortsOptions,
): Promise<Record<Name, number>>;
