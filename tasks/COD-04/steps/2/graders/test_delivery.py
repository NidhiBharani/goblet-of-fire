def test_freight():
    from dune_freight import fee
    from spec_freight import test_dry

    test_dry()
    assert [fee(n) for n in (0, 1, 5, 5.1, 11)] == [0, 7, 7, 14, 21]
