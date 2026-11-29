import extractor


def test_package_exposes_its_version() -> None:
    assert extractor.__version__ == "0.1.0"
