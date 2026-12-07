import copy, importlib.util, json, pathlib, unittest
ROOT=pathlib.Path(__file__).resolve().parents[1]
spec=importlib.util.spec_from_file_location('matrix_validator',ROOT/'scripts/validate-dogstar-acceptance.py')
v=importlib.util.module_from_spec(spec);spec.loader.exec_module(v)
matrix=json.loads((ROOT/'docs/rfb/ACCEPTANCE-MATRIX.json').read_text())
expected=v.source_ids(ROOT/'docs/rfb/ACCEPTANCE-CRITERIA.json')
class TestAcceptance(unittest.TestCase):
    def test_actual_matrix(self):
        self.assertEqual(v.validate(matrix,expected)[0],[])
        self.assertEqual(len(expected),419)
    def check_rejected(self,mutator):
        m=copy.deepcopy(matrix);mutator(m);self.assertTrue(v.validate(m,expected)[0])
    def test_missing(self):
        self.check_rejected(lambda m:m['rounds'][0]['criteria'].pop())
    def test_changed_wording(self):
        self.check_rejected(lambda m:m['rounds'][0]['criteria'][0].update(description='different'))
    def test_false_pass(self):
        self.check_rejected(lambda m:m['rounds'][0]['criteria'][0].update(status='PASS',evidence={}))
    def test_false_accept(self):
        self.check_rejected(lambda m:m['rounds'][0].update(status='ACCEPTED'))
    def test_unjustified_na(self):
        self.check_rejected(lambda m:m['rounds'][-1]['criteria'][0].update(status='N/A',reason=''))
    def test_duplicate(self):
        self.check_rejected(lambda m:m['rounds'][0]['criteria'].append(copy.deepcopy(m['rounds'][0]['criteria'][0])))
if __name__=='__main__': unittest.main()
