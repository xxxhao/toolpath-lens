import type { MachineId } from '../core/types';

/** 界面上优先展示中文厂牌名，控制器系列仍保留英文全称。 */
export const MACHINE_UI_NAMES: Record<MachineId, string> = {
  fanuc: '发那科',
  mazak: '马扎克',
  okuma: '大隈',
  brother: '兄弟',
};

export function machineUiName(id: MachineId): string {
  return MACHINE_UI_NAMES[id] ?? id.toUpperCase();
}
