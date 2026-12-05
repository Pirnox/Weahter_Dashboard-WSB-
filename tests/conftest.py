import importlib.util
import os
import pathlib

import boto3
import pytest
from moto import mock_aws

ROOT = pathlib.Path(__file__).resolve().parents[1]

os.environ.update(
    AWS_DEFAULT_REGION="eu-central-1",
    AWS_ACCESS_KEY_ID="testing",
    AWS_SECRET_ACCESS_KEY="testing",
    AWS_SESSION_TOKEN="testing",
    WEATHER_CACHE_TABLE="WeatherCache",
    FAVORITES_TABLE="Favorites",
    OWM_API_KEY_PARAM="/weather-dashboard/owm-api-key",
    CACHE_TTL_SECONDS="600",
)


def _load(name: str, rel: str):
    spec = importlib.util.spec_from_file_location(name, ROOT / rel)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


@pytest.fixture
def aws():
    with mock_aws():
        ddb = boto3.client("dynamodb")
        ddb.create_table(
            TableName="WeatherCache",
            BillingMode="PAY_PER_REQUEST",
            AttributeDefinitions=[{"AttributeName": "cacheKey", "AttributeType": "S"}],
            KeySchema=[{"AttributeName": "cacheKey", "KeyType": "HASH"}],
        )
        ddb.create_table(
            TableName="Favorites",
            BillingMode="PAY_PER_REQUEST",
            AttributeDefinitions=[
                {"AttributeName": "clientId", "AttributeType": "S"},
                {"AttributeName": "city", "AttributeType": "S"},
            ],
            KeySchema=[
                {"AttributeName": "clientId", "KeyType": "HASH"},
                {"AttributeName": "city", "KeyType": "RANGE"},
            ],
        )
        boto3.client("ssm").put_parameter(
            Name="/weather-dashboard/owm-api-key", Value="test-key", Type="SecureString"
        )
        yield


@pytest.fixture
def weather(aws):
    return _load("weather_app", "backend/weather/app.py")


@pytest.fixture
def favorites(aws):
    return _load("favorites_app", "backend/favorites/app.py")
