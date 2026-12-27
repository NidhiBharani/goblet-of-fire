/** Written as the egress proxy compares it: the names of a request are lower case, without a last dot. */
export function tidyAddress(address: string): string {
  return address.trim().toLowerCase().replace(/\.$/, '');
}
