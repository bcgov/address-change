"""Offline reusable-workflow contract and input-validation checks."""
from pathlib import Path
import subprocess
import unittest

import yaml

ROOT = Path(__file__).resolve().parents[2]
WORKFLOW = yaml.load((ROOT / '.github/workflows/address-change-database.yml').read_text(),
                     Loader=yaml.BaseLoader)


class DatabaseWorkflowTests(unittest.TestCase):
    def test_manual_and_reusable_interfaces_match(self):
        manual = WORKFLOW['on']['workflow_dispatch']['inputs']
        reusable = WORKFLOW['on']['workflow_call']['inputs']
        self.assertEqual(set(manual), set(reusable))
        for name, spec in reusable.items():
            self.assertEqual(spec['type'], 'string')
            if 'default' in manual[name]:
                self.assertEqual(spec.get('default', manual[name]['default']), manual[name]['default'])
        self.assertEqual(reusable['recovery_mode']['default'], 'new-database')
        secrets = WORKFLOW['on']['workflow_call']['secrets']
        self.assertEqual(set(secrets), {'OC_TOKEN'})
        self.assertEqual(secrets['OC_TOKEN']['required'], 'true')
        self.assertEqual(WORKFLOW['jobs']['database']['env']['PATRONI_VALUES_FILE'], '${{ inputs.patroni_values_file }}')

    def test_credentials_and_environment_are_only_used_after_validation(self):
        validation = WORKFLOW['jobs']['validate']
        deployment = WORKFLOW['jobs']['database']
        self.assertNotIn('environment', validation)
        self.assertNotIn('secrets.', str(validation))
        self.assertIn('validate', deployment['needs'])
        self.assertEqual(deployment['environment'], '${{ inputs.environment }}')
        self.assertEqual(WORKFLOW['concurrency']['group'],
                         'address-change-database-${{ inputs.environment }}')
        self.assertEqual(WORKFLOW['concurrency']['cancel-in-progress'], 'false')

    def run_validation(self, **overrides):
        env = dict(OPERATION='bootstrap', TARGET_ENV='test', RECOVERY_MODE='new-database',
                   RECOVERY_DATABASE='')
        env.update(overrides)
        script = WORKFLOW['jobs']['validate']['steps'][0]['run']
        return subprocess.run(['/bin/bash', '-c', script], env=env,
                              text=True, capture_output=True)

    def test_manual_choices_are_accepted_for_reusable_calls(self):
        choices = WORKFLOW['on']['workflow_dispatch']['inputs']
        for operation in choices['operation']['options']:
            for environment in choices['environment']['options']:
                for mode in choices['recovery_mode']['options']:
                    with self.subTest(operation=operation, environment=environment, mode=mode):
                        result = self.run_validation(OPERATION=operation, TARGET_ENV=environment,
                                                     RECOVERY_MODE=mode, RECOVERY_DATABASE='address_change')
                        self.assertEqual(result.returncode, 0, result.stderr)

    def test_invalid_calls_are_rejected_without_using_credentials(self):
        for overrides in [dict(TARGET_ENV='dev'), dict(TARGET_ENV=''),
                          dict(TARGET_ENV='test; exit 0'), dict(OPERATION='delete-all'),
                          dict(RECOVERY_MODE='overwrite'), dict(OPERATION='recover')]:
            with self.subTest(overrides=overrides):
                self.assertNotEqual(self.run_validation(**overrides).returncode, 0)


if __name__ == '__main__':
    unittest.main()
