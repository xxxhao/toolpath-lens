import type {
  DialectDetection,
  MachineId,
  MachineProfile,
  MachineSelection,
} from './types';

export const MACHINE_IDS: MachineId[] = ['fanuc', 'mazak', 'okuma', 'brother'];

const PROFILES: MachineProfile[] = [
  {
    id: 'fanuc',
    name: '发那科 Fanuc',
    shortName: 'FANUC',
    family: '0i-F / 31i-B 系列',
    accent: '#f2b84b',
    notes: 'ISO/EIA 铣削常用子集；% + Oxxxx 程序结构，G54–G59 工件坐标、G43 刀长补偿、M98/M198 子程序、G73/G81–G89 固定循环。',
    supported: [
      'G0–G3、G17–G19、G20/G21、G90/G91',
      'G28/G30、G53、G54–G59、G54.1 Pn（扩展坐标）',
      'G50/G51 缩放（近似建模）、G52 局部坐标',
      'G73/G74/G76–G89 固定循环、G98/G99',
      'M98/M198/M99 子程序、M3/M4/M5/M6/M8/M9',
    ],
    unsupported: [
      '宏程序 IF/GOTO/# 变量（会提示并跳过）',
      'G68 坐标旋转、极坐标/圆柱插补、四/五轴联动',
      'G41/G42 半径补偿不参与刀路偏移，仅记录',
    ],
  },
  {
    id: 'mazak',
    name: '马扎克 Mazak',
    shortName: 'MAZAK',
    family: 'Smooth / Matrix · EIA/ISO',
    accent: '#ff8b5e',
    notes: '支持 Mazak 铣削的 EIA/ISO 程序（Smooth/Matrix）。MAZATROL 对话式编程不是 ISO G 代码，不在本解析器范围内。',
    supported: [
      'Mazak EIA/ISO 铣削常用 G 代码子集',
      'G54–G59 工件坐标、G43/G49、M98/M99',
      'G73/G81–G89 固定循环、G50/G51 缩放（近似）',
      'MAZAK / SMOOTH / MAZATROL 注释用于自动识别',
    ],
    unsupported: [
      'MAZATROL 对话式单元/会话程序（仅识别，不解析）',
      'Mazak 专有 G 代码（如 G53.5）、宏程序变量',
      '多轴联动、G68 坐标旋转、动态补偿',
    ],
  },
  {
    id: 'okuma',
    name: '大隈 Okuma',
    shortName: 'OKUMA',
    family: 'OSP · EIA/ISO',
    accent: '#5cc8ff',
    notes: '支持 Okuma OSP 的 EIA/ISO 程序：$Oxxxx.MIN% 程序头、G15 Hn 工件坐标、G56 Hn 刀具长度补偿、CALL/RTS 子程序。',
    supported: [
      'Okuma EIA/ISO 铣削常用 G 代码子集',
      'G15 H01–H99 工件坐标（H01 对应 G54）',
      'G56 Hn 刀具长度补偿（仅记录，不改变刀路几何）',
      'CALL Oxxxx / RTS 文本内子程序',
      'G51/G50 在 Okuma 下不作为缩放处理（提示并忽略）',
    ],
    unsupported: [
      'Okuma 会话式编程（OSP 对话）',
      'G51/G50 以外的 Okuma 专有指令、V 变量/宏',
      '多轴联动、G68、车削循环',
    ],
  },
  {
    id: 'brother',
    name: '兄弟 Brother',
    shortName: 'BROTHER',
    family: 'B00 系列',
    accent: '#a99bff',
    notes: '支持 Brother B00 系列（Speedio 等）铣削常用 ISO G 代码子集；程序结构与 Fanuc 类似，使用 G54–G59、G43、G73/G81–G89 与 M98/M99。',
    supported: [
      'G0–G3、G17–G19、G20/G21、G90/G91',
      'G54–G59、G43/G49、G50/G51 缩放（近似）',
      'G73/G74/G76–G89 固定循环、G98/G99',
      'M98/M99 文本内子程序、M3/M4/M5/M6/M8/M9',
    ],
    unsupported: [
      'Brother 专用高速循环/攻丝选项',
      '宏程序变量与 GOTO',
      'G68 坐标旋转、四/五轴联动',
    ],
  },
];

export const MACHINE_PROFILES: readonly MachineProfile[] = PROFILES;

const PROFILE_MAP: Record<MachineId, MachineProfile> = PROFILES.reduce(
  (acc, profile) => {
    acc[profile.id] = profile;
    return acc;
  },
  {} as Record<MachineId, MachineProfile>,
);

export function getMachineProfile(id: MachineId): MachineProfile {
  return PROFILE_MAP[id];
}

/**
 * 返回用于界面展示的一句话机床描述。
 * 可传 MachineId 或 detectDialect 的结果；未知值按通用 ISO 描述。
 */
export function describeMachine(machine: MachineSelection | DialectDetection): string {
  if (machine === 'auto') return '自动识别机床方言';
  const id = typeof machine === 'string' ? machine : machine.id;
  const profile = PROFILE_MAP[id];
  if (!profile) return '通用 ISO G 代码';
  return `${profile.name} · ${profile.family}`;
}

interface Rule {
  id: MachineId;
  pattern: RegExp;
  score: number;
  evidence: string;
}

const DETECTION_RULES: Rule[] = [
  // Okuma OSP 特征
  { id: 'okuma', pattern: /\$\s*O\s*\d+/m, score: 12, evidence: '发现 Okuma 程序头 $O...MIN%' },
  { id: 'okuma', pattern: /\bG\s*15\s*H\s*\d+/m, score: 8, evidence: '发现 Okuma G15 Hn 工件坐标指令' },
  { id: 'okuma', pattern: /\bG\s*56\s*H\s*\d+/m, score: 5, evidence: '发现 Okuma G56 Hn 刀长补偿指令' },
  { id: 'okuma', pattern: /(^|\n)\s*CALL\s+O?\s*\d+/m, score: 6, evidence: '发现 Okuma CALL 子程序调用' },
  { id: 'okuma', pattern: /(^|\n)\s*RTS\b/m, score: 5, evidence: '发现 Okuma RTS 子程序返回' },
  { id: 'okuma', pattern: /OKUMA|OSP(?:-P\d+)?|大隈|大畏/i, score: 9, evidence: '注释/程序名标记为 Okuma OSP' },

  // Mazak 特征
  { id: 'mazak', pattern: /MAZAK|MAZATROL|SMOOTH|MATRIX|马扎克/i, score: 9, evidence: '注释/程序名标记为 Mazak' },
  { id: 'mazak', pattern: /\bG\s*54\.1\s*P\s*\d+/m, score: 1, evidence: '包含扩展工件坐标 G54.1 Pn' },

  // Brother 特征
  { id: 'brother', pattern: /BROTHER|B00|SPEEDIO|兄弟/i, score: 9, evidence: '注释/程序名标记为 Brother B00' },

  // Fanuc 特征
  { id: 'fanuc', pattern: /FANUC|发那科|0I-F|31I-B|31I-A|0I-MF/i, score: 9, evidence: '注释/程序名标记为 Fanuc' },
  { id: 'fanuc', pattern: /(^|\n)\s*%\s*(O\s*\d+)?/m, score: 1, evidence: '使用 % 作为程序起止符' },
  { id: 'fanuc', pattern: /(^|\n)\s*O\s*\d+/m, score: 1, evidence: '使用 Oxxxx 程序号' },
  { id: 'fanuc', pattern: /\bG\s*43\b/m, score: 2, evidence: '使用 G43 刀具长度补偿（Fanuc/Brother 常见）' },
  { id: 'fanuc', pattern: /\bG\s*28\b/m, score: 1, evidence: '使用 G28 自动返回参考点' },
  { id: 'fanuc', pattern: /\b(G\s*54|M\s*30)\b/m, score: 1, evidence: '使用 G54/M30 标准 ISO 结构' },
];

/**
 * 按程序内容打分识别机床方言。返回 scores 相加后的排序，最高分即 id。
 * 通用 ISO 程序没有明显特征时默认归为发那科 Fanuc。
 */
export function detectDialect(code: string): DialectDetection {
  const text = (code ?? '').replace(/\r\n?/g, '\n');
  const scores: Record<MachineId, number> = { fanuc: 1, mazak: 0, okuma: 0, brother: 0 };
  const evidence: Record<MachineId, string[]> = { fanuc: [], mazak: [], okuma: [], brother: [] };

  for (const rule of DETECTION_RULES) {
    if (rule.pattern.test(text)) {
      scores[rule.id] += rule.score;
      if (!evidence[rule.id].includes(rule.evidence)) evidence[rule.id].push(rule.evidence);
    }
  }
  // 明确标注但程序很短时也保证名称标记权重：规则已经覆盖。
  if (!text.trim()) {
    evidence.fanuc.push('空程序，默认按 Fanuc 通用 ISO 处理');
  } else if (evidence.fanuc.length === 0) {
    evidence.fanuc.push('未发现其他机床专有特征，默认按 Fanuc 通用 ISO 处理');
  }

  const ranking = MACHINE_IDS.map((id) => ({ id, score: scores[id] })).sort((a, b) => b.score - a.score);
  const best = ranking[0];
  const tied = ranking.filter((r) => r.score === best.score).length > 1;
  // 0.45 是没有任何特征时的基线；强特征（名称标记、Okuma 程序头）可达到 0.9 以上。
  const rawConfidence = best.score / (best.score + 2);
  let confidence = Math.round(Math.min(0.99, Math.max(0.3, rawConfidence)) * 100) / 100;
  const id = best.id;
  if (tied) {
    // 多个机床特征并列最高分时仍以排序第一为准（保证 ranking[0].id === id），但降低置信度。
    confidence = Math.min(confidence, 0.5);
    evidence[id].push('存在得分并列的机床特征，置信度已降低，请核对机床选择');
  }
  return {
    id,
    confidence,
    evidence: evidence[id].length > 0 ? evidence[id] : ['默认按 Fanuc 通用 ISO 处理'],
    ranking,
  };
}
