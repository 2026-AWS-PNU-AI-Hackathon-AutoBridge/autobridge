import type { Schema } from '@/types/api';
export const initialConnection: Schema<'Connection'> = {
  transport: 'modbus_tcp',
  host: '',
  port: 5020,
  slaveId: 1,
  baud: null,
  parity: null,
  deviceInstance: null,
  pollMs: 1000,
};
