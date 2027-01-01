import { describe, expect, it } from 'vitest';
import { cleanOcrLine, convertOcrText, OCR_WHITELIST, __test__ } from '../../src/ocr/clean';

describe('cleanOcrLine · OCR 易混字符修正', () => {
  it('修正 G0O / X1O.5 / Y-2.S', () => {
    const r = cleanOcrLine('G0O X1O.5 Y-2.S');
    expect(r.code).toBe('G00 X10.5 Y-2.5');
    expect(r.valid).toBe(true);
    expect(r.corrections).toBe(3);
  });

  it('数字区内的 O/I/L/S/Z/B 被保守修正', () => {
    expect(cleanOcrLine('X1O Y2S Z-3O. FSOO S1OOO').code).toBe('X10 Y25 Z-30. F500 S1000');
    expect(cleanOcrLine('G0I X-2LS X2LO').code).toBe('G01 X-215 X210');
    expect(cleanOcrLine('G1 X1|25').code).toBe('G1 X1125');
  });

  it('保留合法的独立地址，不把 X/Y/Z/I/J/K 当数字', () => {
    const r = cleanOcrLine('G02 X10.5 Y-3. I5 J-2.5 K0. R5.');
    expect(r.code).toBe('G02 X10.5 Y-3. I5 J-2.5 K0. R5.');
    expect(r.corrections).toBe(0);
  });

  it('处理纯字母噪声而不制造假地址', () => {
    expect(cleanOcrLine('HELLO WORLD').noiseOnly).toBe(true);
    expect(cleanOcrLine('HELLO WORLD').code).toBe('');
  });

  it('漏读地址字母的独立数字不拼进 G/M 词（GO 750. → G0）', () => {
    const r = cleanOcrLine('GO 750.');
    expect(r.code).toBe('G0');
    expect(r.code).not.toContain('G07');
    expect(r.removedChars).toBeGreaterThanOrEqual(3);
    expect(r.warnings.some((w) => w.includes('无法归属'))).toBe(true);
  });

  it('坐标值后跨空白不合并，圆弧缺失的 I 由裸数字按 1 补回', () => {
    const r = cleanOcrLine('G3 X60. YO. 110. JO.');
    expect(r.code).toBe('G3 X60. Y0. I10. J0.');
    expect(r.warnings.some((w) => w.includes('无法归属'))).toBe(false);
    expect(r.corrections).toBe(3);
  });

  it('圆弧行被读成裸数字的 I/J 中心地址按 1 补回', () => {
    expect(cleanOcrLine('G03 X90. Y10. 10. J10.').code).toBe('G03 X90. Y10. I0. J10.');
    expect(cleanOcrLine('G03 X90. Y10. 110. J10.').code).toBe('G03 X90. Y10. I10. J10.');
    expect(cleanOcrLine('G03 X0. Y50. 10. J-10.').code).toBe('G03 X0. Y50. I0. J-10.');
    expect(cleanOcrLine('G02 X20. Y0. I10. 10.').code).toBe('G02 X20. Y0. I10. J0.');
  });

  it('I/J 已齐全或非圆弧行不补中心地址，裸数字仍被报告', () => {
    const both = cleanOcrLine('G03 X10. Y0. I10. J0. 10.');
    expect(both.code).toBe('G03 X10. Y0. I10. J0.');
    expect(both.warnings.some((w) => w.includes('无法归属'))).toBe(true);
    expect(both.confidence).toBeLessThanOrEqual(58);
    const linear = cleanOcrLine('G01 X10. Y20. 10.');
    expect(linear.code).toBe('G01 X10. Y20.');
    expect(linear.warnings.some((w) => w.includes('无法归属'))).toBe(true);
  });

  it('跨空白的 IO. 不被并入上一个坐标值', () => {
    expect(cleanOcrLine('GO3 X90. Y1. IO. J10.').code).toBe('G03 X90. Y1. I0. J10.');
  });

  it('G99 没有固定循环上下文时只提示不自动改写为 G90', () => {
    const r = cleanOcrLine('G99 G21 G17');
    expect(r.code).toBe('G99 G21 G17');
    expect(r.warnings.some((w) => w.includes('G90'))).toBe(true);
    const ok = cleanOcrLine('G99 G83 X10. Z-5. R2. Q2. F100.');
    expect(ok.warnings.some((w) => w.includes('G90'))).toBe(false);
    expect(cleanOcrLine('G90 G21 G17').warnings).toEqual([]);
  });

  it('raw 已有 I 地址时圆弧修复不再追加 I（包括 OCR 重复 I1 I0）', () => {
    // I/J 都已有：即使 raw 中 I 重复，也只原样分词，不追加第三个 I。
    const dup = cleanOcrLine('G03 X90. Y10. I1 I0. J10.');
    expect(dup.code).toBe('G03 X90. Y10. I1 I0. J10.');
    expect((dup.code.match(/I/g) ?? []).length).toBe(2);
    // 已有 I、缺 J、还有裸数字时：只补 J，不再补 I。
    const jOnly = cleanOcrLine('G03 X90. Y10. I0. 10.');
    expect(jOnly.code).toBe('G03 X90. Y10. I0. J0.');
    expect((jOnly.code.match(/I/g) ?? []).length).toBe(1);
  });

  it('容忍词内空格与逐字符空格，同时保留词边界', () => {
    expect(cleanOcrLine('G 0 0 X 1 0 Y - 5 . 5').code).toBe('G00 X10 Y-5.5');
    expect(cleanOcrLine('G 54 . 1 P 1').code).toBe('G54.1 P1');
    expect(cleanOcrLine('M 3 0').code).toBe('M30');
    expect(cleanOcrLine('X - 10.5 Y + 2.0').code).toBe('X-10.5 Y2.0');
  });
});

describe('cleanOcrLine · 格式与分词', () => {
  it('大写、去空格并规范分词', () => {
    expect(cleanOcrLine('g 0 2 x 1 0 . 5 y - 3 . r 5 .').code).toBe('G02 X10.5 Y-3. R5.');
    expect(cleanOcrLine('G1X10Y20F500M03').code).toBe('G1 X10 Y20 F500 M03');
  });

  it('全角字符与 Unicode 负号归一化', () => {
    expect(cleanOcrLine('Ｇ０２　Ｘ１０．５　Ｙ−３．').code).toBe('G02 X10.5 Y-3.');
  });

  it('小数格式与负号', () => {
    expect(cleanOcrLine('X.5Y-.25').code).toBe('X0.5 Y-0.25');
    expect(cleanOcrLine('G0 X10. Y-3.').code).toBe('G0 X10. Y-3.');
    expect(cleanOcrLine('G0 X+10 Y+0.5').code).toBe('G0 X10 Y0.5');
  });

  it('支持行号、坐标系数、刀具/子程序与固定循环词', () => {
    expect(cleanOcrLine('N10 G54.1 P1 G90 G0 X0 Y0').code).toBe('N10 G54.1 P1 G90 G0 X0 Y0');
    expect(cleanOcrLine('M98 P0001').code).toBe('M98 P0001');
    expect(cleanOcrLine('T1 M6').code).toBe('T1 M6');
    expect(cleanOcrLine('G83 G99 X10. Y20. Z-12. R2. Q3. F120.').code).toBe('G83 G99 X10. Y20. Z-12. R2. Q3. F120.');
    expect(cleanOcrLine('N20G43H1Z50.').code).toBe('N20 G43 H1 Z50.');
  });

  it('超长 G/M 数字被丢弃而不是拼成非法代码', () => {
    // G001 → G00（多出的 1 丢弃）。
    const r = cleanOcrLine('G001 X10');
    expect(r.code).toBe('G00 X10');
    expect(cleanOcrLine('G54.1 P1').code).toBe('G54.1 P1');
  });

  it('花括号与其他噪声字符被清除', () => {
    expect(cleanOcrLine('{G0O X1O Y-5}').code).toBe('G00 X10 Y-5');
    expect(cleanOcrLine('G0 X10 [Y20]').code).toBe('G0 X10 Y20');
    expect(cleanOcrLine('G0 X10*').code).toBe('G0 X10');
    expect(cleanOcrLine('/G0 X10').code).toBe('/G0 X10');
  });
});

describe('cleanOcrLine · 注释与噪声行', () => {
  it('保留括号注释并放到行末', () => {
    expect(cleanOcrLine('N10 G0 X10 (ROUGH CONTOUR) Y5').code).toBe('N10 G0 X10 Y5 (ROUGH CONTOUR)');
    expect(cleanOcrLine('(ROUGH CONTOUR)').code).toBe('(ROUGH CONTOUR)');
    expect(cleanOcrLine('(ROUGH').code).toBe('(ROUGH)');
    expect(cleanOcrLine('(ROUGH (FINISH)) G0 X0').code).toBe('G0 X0 (ROUGH FINISH)');
  });

  it('分号在顶层截断，注释内的分号保留', () => {
    expect(cleanOcrLine('G01 X5 ; this is a note').code).toBe('G01 X5');
    expect(cleanOcrLine('G01 X5 (A;B) Y6').code).toBe('G01 X5 Y6 (A;B)');
  });

  it('纯注释噪声被丢弃，不形成注释', () => {
    expect(cleanOcrLine('(---)').noiseOnly).toBe(true);
    expect(cleanOcrLine('~~~ ~~~').noiseOnly).toBe(true);
    expect(cleanOcrLine('   ').empty).toBe(true);
    expect(cleanOcrLine('').empty).toBe(true);
  });

  it('无法构成地址词的含数字行返回空代码与低置信度', () => {
    const r = cleanOcrLine('12345 ???');
    expect(r.code).toBe('');
    expect(r.valid).toBe(false);
    expect(r.warnings[0]).toContain('未识别出有效 G 代码');
    expect(r.confidence).toBe(12);
  });

  it('缺少数值的轴地址被报告为 dropped 而不是胡乱补数字', () => {
    const r = cleanOcrLine('G1 X10 Y');
    expect(r.code).toBe('G1 X10');
    expect(r.removedChars).toBeGreaterThanOrEqual(1);
    expect(r.corrections).toBe(0);
  });
});

describe('程序头与流程命令', () => {
  it('识别百分号、程序号与 Okuma 程序头', () => {
    expect(cleanOcrLine('%').code).toBe('%');
    expect(cleanOcrLine('O0001').code).toBe('O0001');
    expect(cleanOcrLine('o0010').code).toBe('O0010');
    // O 被读成 0：字符数不变（O001 → 0001）。
    expect(cleanOcrLine('0001').code).toBe('O001');
    expect(cleanOcrLine('00001').code).toBe('O0001');
    expect(cleanOcrLine('O00I0').code).toBe('O0010');
    expect(cleanOcrLine('$O0001.MIN%').code).toBe('$O0001.MIN%');
    expect(cleanOcrLine('SO0001.MIN%').code).toBe('$O0001.MIN%');
    expect(cleanOcrLine('$O1OOO.MIN%').code).toBe('$O1000.MIN%');
    expect(cleanOcrLine('O0010.MIN%').code).toBe('$O0010.MIN%');
  });

  it('程序号行保留括号注释', () => {
    expect(cleanOcrLine('O1001 (BRACKET PLATE)').code).toBe('O1001 (BRACKET PLATE)');
    expect(cleanOcrLine('01001 (BRACKET PLATE)').code).toBe('O1001 (BRACKET PLATE)');
  });

  it('百分号前混入的卡片边框字母噪声被清理', () => {
    const r = cleanOcrLine('CC %');
    expect(r.code).toBe('%');
    expect(r.valid).toBe(true);
    expect(r.isHeader).toBe(true);
  });

  it('支持 Okuma 的 RTS 与 CALL', () => {
    expect(cleanOcrLine('RTS').code).toBe('RTS');
    expect(cleanOcrLine('CALL O1234').code).toBe('CALL O1234');
    expect(cleanOcrLine('CALL 01234').code).toBe('CALL O1234');
    expect(cleanOcrLine('CALL O1000 A1 B2').code).toBe('CALL O1000 A1 B2');
    expect(cleanOcrLine('CALL O1000.MIN').code).toBe('CALL O1000');
  });
});

describe('convertOcrText · 整页结果', () => {
  it('多行、空行与噪声行混合时只输出有效代码', () => {
    const raw = ['%', 'O0001', 'G90 G21', '', '...~~~', 'G0O X1O.5 Y-2.S', '(ROUGH PASS)', 'M30'].join('\n');
    const res = convertOcrText(raw);
    expect(res.code).toBe(['%', 'O0001', 'G90 G21', 'G00 X10.5 Y-2.5', '(ROUGH PASS)', 'M30'].join('\n'));
    expect(res.rawText).toBe(raw);
    expect(res.lines.length).toBe(6);
    expect(res.corrections).toBe(3);
    expect(res.confidence).toBeGreaterThan(50);
    expect(res.lines.find((l) => l.code.includes('G00'))?.corrections).toBe(3);
  });

  it('Tesseract 行置信度与 bbox 被保留，低置信度有警告', () => {
    const res = convertOcrText('G0O X1O.5\nY-2.S', [
      { text: 'G0O X1O.5', confidence: 88, bbox: { x0: 1, y0: 2, x1: 30, y1: 12 } },
      { text: 'Y-2.S', confidence: 54, bbox: { x0: 1, y0: 14, x1: 20, y1: 24 } },
    ]);
    expect(res.code).toBe('G00 X10.5\nY-2.5');
    expect(res.lines[0].bbox).toEqual({ x0: 1, y0: 2, x1: 30, y1: 12 });
    expect(res.lines[0].confidence).toBeGreaterThanOrEqual(80);
    expect(res.lines[1].confidence).toBeLessThan(60);
    expect(res.warnings.some((w) => w.includes('置信度偏低'))).toBe(true);
    expect(res.warnings[0]).toContain('已自动修正');
  });

  it('无法成形的一行进入 lines（code 为空）并产生 warning', () => {
    const res = convertOcrText('G0 X10\n12345 ???\nM30');
    expect(res.code).toBe('G0 X10\nM30');
    expect(res.lines).toHaveLength(3);
    expect(res.lines[1].code).toBe('');
    expect(res.lines[1].confidence).toBeLessThan(30);
    expect(res.warnings.some((w) => w.includes('第 2 行'))).toBe(true);
  });

  it('空输入与纯噪声输入', () => {
    const empty = convertOcrText('');
    expect(empty.code).toBe('');
    expect(empty.lines).toEqual([]);
    expect(empty.confidence).toBe(0);
    const noise = convertOcrText('~~~\n...');
    expect(noise.code).toBe('');
    expect(noise.warnings.some((w) => w.includes('未识别到可用的 G 代码'))).toBe(true);
  });

  it('保留低置信度的程序头与百分号', () => {
    const res = convertOcrText('$O0001.MIN%\nG0 X0\n%', [
      { text: '$O0001.MIN%', confidence: 40 },
      { text: 'G0 X0', confidence: 92 },
      { text: '%', confidence: 0 },
    ]);
    expect(res.code).toBe('$O0001.MIN%\nG0 X0\n%');
    expect(res.lines[0].code).toBe('$O0001.MIN%');
    expect(res.lines[2].confidence).toBe(96);
  });
});

describe('内部辅助函数与白名单', () => {
  it('白名单覆盖可识别的全部 OCR 字符，不含中文标点', () => {
    for (const ch of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.%+-/#(),=*:[]<>_$;!') {
      expect(OCR_WHITELIST).toContain(ch);
    }
    // Tesseract 7 必须把空格纳入白名单，才能保留词间距和有效置信度。
    expect(OCR_WHITELIST.endsWith(' ')).toBe(true);
    expect(OCR_WHITELIST).not.toContain('中');
    expect(OCR_WHITELIST).not.toContain('l');
  });

  it('splitComments 拆分顶层分号与注释', () => {
    expect(__test__.splitComments('G0 X0 (A;B) ; tail')).toEqual({ codePart: 'G0 X0  ', comments: ['A;B'] });
  });
});

describe('点阵屏幕 / 增强引擎的 OCR 修复', () => {
  it('乘号与全角货币符号归一化为 X / Y', () => {
    expect(cleanOcrLine('G0×14.3').code).toBe('G0 X14.3');
    expect(cleanOcrLine('G68 X0. ￥0. R16.').code).toBe('G68 X0. Y0. R16.');
  });

  it('G01 后被读成 6/C 的下一个 G 地址被修复', () => {
    const r = cleanOcrLine('G01691X-4.3F200.');
    expect(r.code).toBe('G01 G91 X-4.3 F200.');
    expect(r.corrections).toBeGreaterThanOrEqual(1);
  });

  it('G43/G44 后被读成 7/2 的 Z 地址被修复', () => {
    expect(cleanOcrLine('G43761.68-0.005H16M08').code).toBe('G43 Z61.68 H16 M08');
    expect(cleanOcrLine('G43261.68H16M08').code).toBe('G43 Z61.68 H16 M08');
  });

  it('无 X/Y 的整圆圆弧也补回被读成裸数字的 I，并放在进给地址前', () => {
    expect(cleanOcrLine('G02114.3F700.').code).toBe('G02 I14.3 F700.');
  });

  it('坐标 Y 被读成 V、X 被读成 % 时只在代码区修复', () => {
    expect(cleanOcrLine('G02X0.v-100.70R20.00F1800.').code).toBe('G02 X0. Y-100.70 R20.00 F1800.');
    expect(cleanOcrLine('G01%-105.50Y57.28').code).toBe('G01 X-105.50 Y57.28');
    expect(cleanOcrLine('G03%-83.77Y58.2R102.').code).toBe('G03 X-83.77 Y58.2 R102.');
  });

  it('行首 G 被读成 0/C 时修复为 G0x', () => {
    expect(cleanOcrLine('001X67.Y76.91').code).toBe('G01 X67. Y76.91');
    expect(cleanOcrLine('C03X78.87Y90.53R-120.00').code).toBe('G03 X78.87 Y90.53 R-120.00');
  });

  it('注释中的 V 不被误改为 Y', () => {
    expect(cleanOcrLine('G0Z62.02(GONG VI TU TAI)').code).toBe('G0 Z62.02 (GONG VI TU TAI)');
  });

  it('圆弧行 X 与下一坐标粘连时补回 Y 地址', () => {
    expect(cleanOcrLine('C03 X78.8790.53R-120.00').code).toBe('G03 X78.87 Y90.53 R-120.00');
    expect(cleanOcrLine('G03X-88.961-99.67R2.50').code).toBe('G03 X-88.96 Y-99.67 R2.50');
  });

  it('独立 G69 行首 G 被读成 0，以及 G0 后 Z 被读成 7 时修复', () => {
    expect(cleanOcrLine('069;').code).toBe('G69');
    expect(cleanOcrLine('G0769.095+0.005E').code).toBe('G0 Z69.095');
  });
});
