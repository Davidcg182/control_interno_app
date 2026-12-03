import type { Dto } from '../../modules/a/contracts/index.ts';

export const Probe = (props: { dto?: Dto }) => <span>{String(props.dto)}</span>;
