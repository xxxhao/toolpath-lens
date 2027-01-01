import { describe, expect, it } from 'vitest';
import {
  MACHINE_IDS,
  MACHINE_PROFILES,
  SAMPLES,
  describeMachine,
  detectDialect,
  getMachineProfile,
} from '../../src/core';

describe('机床方言识别与档案', () => {
  it('提供四种机床档案及展示信息', () => {
    expect(MACHINE_PROFILES.map((p) => p.id).sort()).toEqual([...MACHINE_IDS].sort());
    expect([...MACHINE_IDS].sort()).toEqual(['brother', 'fanuc', 'mazak', 'okuma']);
    for (const id of MACHINE_IDS) {
      const profile = getMachineProfile(id);
      expect(profile.name.length).toBeGreaterThan(0);
      expect(profile.family.length).toBeGreaterThan(0);
      expect(profile.supported.length).toBeGreaterThan(0);
      expect(profile.unsupported.length).toBeGreaterThan(0);
      expect(describeMachine(id)).toContain(profile.name);
    }
    expect(describeMachine('auto')).toContain('自动');
    expect(getMachineProfile('mazak').notes).toContain('MAZATROL');
  });

  it('四个示例分别被识别为对应机床', () => {
    expect(SAMPLES.length).toBeGreaterThanOrEqual(5);
    for (const sample of SAMPLES) {
      const detection = detectDialect(sample.code);
      expect(detection.id).toBe(sample.machine);
      expect(detection.ranking).toHaveLength(4);
      expect(detection.ranking[0].id).toBe(detection.id);
      expect(detection.confidence).toBeGreaterThanOrEqual(0);
      expect(detection.confidence).toBeLessThanOrEqual(1);
      expect(detection.evidence.length).toBeGreaterThan(0);
    }
  });

  it('无特征 ISO 程序默认识别为 Fanuc', () => {
    const detection = detectDialect('%\nO1234\nG90 G21 G17 G40 G49 G80\nG54\nG0 X0 Y0 Z10\nM30\n%');
    expect(detection.id).toBe('fanuc');
    expect(detection.confidence).toBeGreaterThan(0.5);
    expect(detection.evidence.length).toBeGreaterThan(0);
    expect(Math.max(...detection.ranking.map((r) => r.score))).toBe(
      detection.ranking.find((r) => r.id === detection.id)?.score,
    );
  });

  it('Okuma 程序头与 G15/G56/CALL/RTS 证据优先于通用 ISO 特征', () => {
    const code = '$O1234.MIN%\nG15 H01\nG56 H01\nCALL O2000\nM02\n%\n$O2000.MIN%\nG0 X10\nRTS\n%';
    const detection = detectDialect(code);
    expect(detection.id).toBe('okuma');
    expect(detection.confidence).toBeGreaterThan(0.9);
    expect(detection.evidence.join(' ')).toContain('$O');
    expect(detection.evidence.join(' ')).toContain('CALL');
    expect(detection.ranking.find((r) => r.id === 'okuma')?.score).toBeGreaterThan(
      detection.ranking.find((r) => r.id === 'fanuc')?.score ?? 0,
    );
  });

  it('名称注释可识别 Mazak / Brother / Fanuc，且互相不误判', () => {
    expect(detectDialect('%\n(MAZAK SMOOTH EIA/ISO)\nG0 X0\nM30').id).toBe('mazak');
    expect(detectDialect('%\n(BROTHER B00 SPEEDIO)\nG0 X0\nM30').id).toBe('brother');
    expect(detectDialect('%\n(FANUC 0I-F)\nG43 H01 Z10.\nM30').id).toBe('fanuc');
    expect(detectDialect('(MAZATROL PROGRAM)\nG0 X0').id).toBe('mazak');
  });

  it('空程序也能返回合法且稳定的检测结果', () => {
    const empty = detectDialect('');
    expect(empty.id).toBe('fanuc');
    expect(empty.confidence).toBeGreaterThan(0);
    expect(empty.evidence.length).toBeGreaterThan(0);
    expect(empty.ranking.every((r) => Number.isFinite(r.score))).toBe(true);
  });

  it('中文机床注释同样可触发识别', () => {
    expect(detectDialect('%\n(发那科 0i-F)\nG0 X0\nM30').id).toBe('fanuc');
    expect(detectDialect('%\n(马扎克 EIA/ISO)\nG0 X0\nM30').id).toBe('mazak');
    expect(detectDialect('%\n(大隈 OSP-P300)\nG0 X0\nM30').id).toBe('okuma');
    expect(detectDialect('%\n(兄弟 B00)\nG0 X0\nM30').id).toBe('brother');
  });

  it('多个最高特征并列时 ranking[0].id 仍等于 id，并降低置信度', () => {
    const detection = detectDialect('%\n(MAZAK)\n(BROTHER B00)\nG0 X0\nM30');
    expect(detection.ranking[0].id).toBe(detection.id);
    expect(detection.confidence).toBeLessThanOrEqual(0.5);
    expect(detection.evidence.join(' ')).toContain('并列');
  });
});
