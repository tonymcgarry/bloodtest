# JavaScript reference implementations

These are the former runtime helpers, retained only as offline test oracles during the native Blood migration. They are not installed or called by bloodtest. The regression/Git/requirements fixture tests now exercise the native implementation through `test/native-regression.mjs`; mutation and visual behavior have native unit and integration coverage too.

All new runtime behavior belongs in `bloodtest/*.blood`. The JavaScript here should remain a reference for existing behavior, not a second product implementation.
