import importlib.util
import json
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location('nuwa_export', Path(__file__).with_name('export.py'))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)

class PluginExportTests(unittest.TestCase):
    def test_defaults_do_not_override_runtime_arguments(self):
        for field, default in [('subject', 'flight_principles'), ('question_type', 'single'),
                               ('difficulty', 'basic'), ('action', 'answer')]:
            result = module.arg(field, {'type': 'string', 'default': default}, input_type='Body')
            self.assertNotIn('bindValue', result)
            self.assertEqual(result['inputType'], 'Body')

    def test_six_types_and_learning_actions_remain_in_contract(self):
        api = json.loads((module.ROOT / 'tools/original-practice-plugin/openapi-aviation.json').read_text(encoding='utf-8'))
        prefix = '/plugins/original-practice/aviation'
        start = module.convert(api, prefix + '/start', 'post', 'start')
        respond = module.convert(api, prefix + '/respond', 'post', 'respond')
        fields = {f['name']: f for f in start['templateConfig']['config']['inputArgs']}
        self.assertIn('short_answer', fields['question_type']['description'])
        fields = {f['name']: f for f in respond['templateConfig']['config']['inputArgs']}
        self.assertIn('hint', fields['action']['description'])
        self.assertIn('give_up', fields['action']['description'])
        self.assertNotIn('bindValue', fields['action'])

if __name__ == '__main__':
    unittest.main()
