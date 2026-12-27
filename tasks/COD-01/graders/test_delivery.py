def test_loads():
    from crates import crates

    assert crates(0, 5) == 0
    assert crates(6, 5) == 2
    assert crates(10, 5) == 2
    assert crates(10**20 + 1, 10) == 10**19 + 1
