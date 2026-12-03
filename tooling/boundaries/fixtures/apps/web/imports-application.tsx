import type { Port } from '../../modules/a/application/index.ts';

export const Probe = (props: { port: Port }) => <span>{String(props.port)}</span>;
