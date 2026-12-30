"""python3 pipeline/test_build.py : checks of the parts that would silently distort breadth."""
import os, sys, unittest
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np, pandas as pd
import build, export

class T(unittest.TestCase):
    def test_corporate_actions(self):
        for text, f in [('Bonus 1:1', .5), ('Bonus 1:2', 2 / 3), ('Face Value Split (Sub-Division) - From Rs 10/- Per Share To Rs 2/- Per Share', .2),
                        ('Face Value Split From Rs.10/- To Re.1/-', .1)]:
            self.assertAlmostEqual(build.parse_factor(text)[0], f, msg=text)
        self.assertEqual(build.parse_factor('Demerger')[1], 'demerger')
        self.assertIsNone(build.parse_factor('Interim Dividend - Rs 5 Per Share')[1])
        self.assertIsNone(build.parse_factor('Bonus Ncrps 1:116')[1])
    def test_score_uses_only_the_past(self):
        s = pd.Series(np.random.default_rng(1).normal(size=600)); a = np.asarray(export.expanding_rank(s), float); t = s.copy(); t[500:] = 99
        b = np.asarray(export.expanding_rank(t), float); np.testing.assert_allclose(a[:500], b[:500])
    def test_ema_and_rsi(self):
        X = np.linspace(100, 160, 300)[:, None].astype(np.float32)
        self.assertLess(build.ema(X, 20)[-1, 0], 160); self.assertGreater(build.rsi(X)[-1, 0], 99)
        self.assertLess(build.rsi(X[::-1])[-1, 0], 1)
if __name__ == '__main__': unittest.main()
