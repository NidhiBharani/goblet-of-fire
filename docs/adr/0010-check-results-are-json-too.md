# Check results are stored as JSON, not JSONB

ADR-0009 left check results as JSONB. A check result says what the check found, which is the final answer or the text of a file the trial left, so it can hold a NUL character just as an attempt's output can. JSONB would refuse it, and the trial could then never be graded. The column is therefore JSON, for the reason and with the consequences ADR-0009 gives. The rest of ADR-0009 stands.
