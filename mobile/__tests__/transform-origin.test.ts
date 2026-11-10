import fs from 'fs';
import path from 'path';
import { origin, pctOrigin } from '../src/ui/transformOrigin';

// React Native's own reading of a transformOrigin style (it has no types of its own).
const processTransformOrigin: (value: string | (string | number)[]) => (string | number)[] = require('react-native/Libraries/StyleSheet/processTransformOrigin').default;

describe('transformOrigin on a phone', () => {
  it('a string with decimals is misread by React Native, the array form is not', () => {
    // What hid the curtains and flowers of Nhà của Pet in the APK: the point they turn around went far off the screen.
    // In development it stops on it; a release build has no such check and turns around a point far off the screen.
    expect(() => processTransformOrigin('90.95238095238095% 93.5%')).toThrow();
    expect(processTransformOrigin(pctOrigin(90.95238095238095, 93.5))).toEqual(['90.95238095238095%', '93.5%', 0]);
    expect(processTransformOrigin(origin('50%', 40.5))).toEqual(['50%', 40.5, 0]);
  });

  it('no screen builds an origin string from numbers', () => {
    const root = path.join(__dirname, '..', 'src');
    const files: string[] = [];
    const walk = (dir: string) => fs.readdirSync(dir, { withFileTypes: true }).forEach((e) => {
      const at = path.join(dir, e.name);
      if (e.isDirectory()) walk(at); else if (/\.tsx?$/.test(e.name)) files.push(at);
    });
    walk(root);
    const bad: string[] = [];
    for (const file of files) {
      fs.readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
        // A template literal, or a written-out string with a decimal point.
        if (/transformOrigin:\s*`/.test(line) || /transformOrigin:\s*'[^']*\d\.\d/.test(line) || /ORIGIN\s*=\s*`/.test(line)) bad.push(`${path.relative(root, file)}:${i + 1}`);
      });
    }
    expect(bad).toEqual([]);
  });
});
