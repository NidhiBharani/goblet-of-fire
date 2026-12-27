import type { Report } from '@goblet/api/report';
export { reportAnswer, type Report } from '@goblet/api/report';
export function configName(r: Report, id: string) {
  const config = r.configs.find((c) => c.versionId === id);
  return config ? config.name + ' v' + String(config.number) : id;
}
