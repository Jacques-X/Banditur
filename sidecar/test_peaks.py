import unittest
import numpy as np
import peaks


class PeakAccumulatorTests(unittest.TestCase):
    def test_arbitrary_byte_boundaries_match_batch(self):
        data = np.random.default_rng(12).integers(-32768, 32768, 9123, dtype=np.int16).astype("<i2").tobytes()
        for step in (1, 319, 1024, 4097):
            acc = peaks.PeakAccumulator(8000)
            for i in range(0, len(data), step):
                acc.add(data[i:i + step])
            self.assertEqual(acc.values, peaks._peaks(data, 8000))
