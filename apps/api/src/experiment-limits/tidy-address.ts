/** Written as the egress proxy compares it: the names of a request are lower case, without a last dot. */
export function tidyAddress(address: string): string {
  return address.trim().toLowerCase().replace(/\.$/, '');
}

/** A list of addresses as it is kept: each tidy, once and in order. */
export function tidyAddresses(addresses: string[]): string[] {
  return [...new Set(addresses.map(tidyAddress))].sort();
}

/** Whether a list of tidy addresses has a domain, however the domain is written. */
export function opens({ addresses }: { addresses: string[] }, domain: string): boolean {
  return addresses.includes(tidyAddress(domain));
}
