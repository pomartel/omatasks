"""Exercise the real marker and receipt protocol without desktop notifications."""
import io
import json
import runpy
import tempfile
import unittest
from contextlib import redirect_stdout
from unittest.mock import Mock, patch


class DeliveryTest(unittest.TestCase):
    def test_failure_retry_deduplication_and_account_change(self):
        with tempfile.TemporaryDirectory() as runtime, patch.dict('os.environ', XDG_RUNTIME_DIR=runtime):
            module = runpy.run_path('Notifier.py')
            bus = Mock()
            second, third = Mock(), Mock()
            for reply in (second, third):
                reply.unpack.return_value = (42,)
            bus.call_sync.side_effect = [module['GLib'].Error('offline'), second, third]
            module['notify'].__globals__['bus'] = bus
            output = io.StringIO()
            with redirect_stdout(output):
                for account in ('one', 'one', 'one', 'two'):
                    module['notify'](dict(account=account, marker='recap', title='Test',
                                          receipt='r', id='task:1', version='v1'))
                module['answered'](None, None, None, None, 'ActionInvoked', [42, 'complete'], None)
            *receipts, action = map(json.loads, output.getvalue().splitlines())
            self.assertEqual([r['delivered'] for r in receipts], [False, True, True, True])
            self.assertEqual(bus.call_sync.call_count, 3)
            self.assertEqual(action, dict(id='task:1', action='complete', version='v1', account='two'))


if __name__ == '__main__':
    unittest.main()
