#!/usr/bin/env python3
"""Populate a development database through the SupplierHub API (Python 3.9+)."""

import argparse
import getpass
import json
import os
import re
import sys
import uuid
from datetime import datetime, timedelta
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import Request, build_opener, ProxyHandler
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--api", default="http://127.0.0.1:8082/api/v1")
    parser.add_argument("--admin-login", default="admin")
    parser.add_argument(
        "--batch", default=uuid.uuid4().hex[:8], help="Unique dataset label"
    )
    args = parser.parse_args()
    if not re.fullmatch(r"[a-zA-Z0-9_-]{1,16}", args.batch):
        parser.error(
            "--batch must contain 1–16 letters, digits, underscores or hyphens"
        )
    base = args.api.rstrip("/")
    if urlsplit(base).scheme not in ("http", "https"):
        parser.error("--api must be an HTTP(S) URL")
    try:
        today = datetime.now(ZoneInfo("Europe/Minsk")).date()
    except ZoneInfoNotFoundError:
        parser.error("Установите часовые пояса: py -3 -m pip install tzdata")
    admin_password = os.environ.get("DEMO_ADMIN_PASSWORD") or getpass.getpass(
        "Пароль администратора: "
    )
    demo_password = os.environ.get("DEMO_USER_PASSWORD") or getpass.getpass(
        "Пароль демонстрационных сотрудников: "
    )
    if not 12 <= len(demo_password) <= 128 or len(demo_password.encode()) > 72:
        parser.error(
            "Demo password must have 12–128 characters and at most 72 UTF-8 bytes"
        )
    # Local API requests should reach the application directly.
    http = (
        build_opener(ProxyHandler({}))
        if urlsplit(base).hostname in ("localhost", "127.0.0.1", "::1")
        else build_opener()
    )
    tokens = {}

    def call(who, method, path, body=None):
        headers = {"Accept": "application/json"}
        if who:
            headers["Authorization"] = "Bearer " + tokens[who]
        data = None
        if body is not None:
            headers["Content-Type"] = "application/json"
            data = json.dumps(body).encode()
        try:
            with http.open(
                Request(base + path, data=data, headers=headers, method=method),
                timeout=30,
            ) as response:
                raw = response.read()
                return json.loads(raw) if raw else None
        except HTTPError as error:
            # Report server messages only, never request bodies or tokens.
            raise RuntimeError(
                f"{method} {path}: HTTP {error.code}: {error.read().decode()[:500]}"
            ) from None

    tokens["admin"] = call(
        None,
        "POST",
        "/auth/login",
        {"login": args.admin_login, "password": admin_password},
    )["accessToken"]
    contract_request = Request(
        base.removesuffix("/api/v1") + "/openapi.json",
        headers={"Authorization": "Bearer " + tokens["admin"]},
    )
    with http.open(contract_request, timeout=30) as response:
        available = json.load(response)["paths"]
    if "/api/v1/analytics/portfolio" not in available:
        raise RuntimeError(
            "Сначала обновите и перезапустите backend с дашбордами аналитики."
        )

    logins = {role: f"demo.{role}.{args.batch}" for role in ("specialist", "manager")}
    page = 0
    while True:
        users = call("admin", "GET", f"/admin/users?page={page}&size=100")
        if any(user["login"] in logins.values() for user in users["items"]):
            raise RuntimeError(
                "Этот набор уже существует или был создан частично. Выберите новый --batch."
            )
        page += 1
        if page >= users["totalPages"]:
            break
    print(f"Создаётся демонстрационный набор {args.batch}", flush=True)
    for role, code, name in (
        ("specialist", "PROCUREMENT_SPECIALIST", "Анна Демонстрационная"),
        ("manager", "PROCUREMENT_MANAGER", "Иван Демонстрационный"),
    ):
        call(
            "admin",
            "POST",
            "/admin/users",
            {
                "login": logins[role],
                "password": demo_password,
                "displayName": name,
                "roles": [code],
            },
        )
        tokens[role] = call(
            None,
            "POST",
            "/auth/login",
            {"login": logins[role], "password": demo_password},
        )["accessToken"]

    call("manager", "GET", "/analytics/portfolio")

    def day(offset=0):
        return (today + timedelta(days=offset)).isoformat()

    def create(path, body, who="specialist"):
        return call(who, "POST", path, body)

    def approve(path):
        return create(
            path + "/decision",
            {"approve": True, "comment": "Согласовано для демонстрации"},
            "manager",
        )

    category = create(
        "/catalog/categories",
        {"code": f"DEMO-{args.batch}", "name": "Офисное оборудование"},
        "manager",
    )
    unit = create(
        "/catalog/units", {"code": f"D-{args.batch}", "name": "Штука"}, "manager"
    )
    products = [
        create(
            "/catalog/products",
            {
                "sku": f"D-{args.batch}-{i}",
                "name": name,
                "categoryId": category["id"],
                "unitId": unit["id"],
            },
        )
        for i, name in enumerate(
            ("Монитор 27 дюймов", "Клавиатура", "Лазерный принтер")
        )
    ]

    def supplier(name, active=True):
        result = create(
            "/suppliers",
            {
                "name": f"{name} [DEMO {args.batch}]",
                "contactName": "Демонстрационный контакт",
                "email": f"demo-{args.batch}@example.org",
                "address": "Минск",
                "phone": "",
                "registrationNumber": "",
            },
        )
        sid = result["id"]
        for product in products:
            create(
                f"/suppliers/{sid}/products",
                {"productId": product["id"], "supplierItemCode": product["sku"]},
            )
        if active:
            request = create(
                f"/suppliers/{sid}/status-requests",
                {"status": "ACTIVE", "reason": "Проверены условия сотрудничества"},
            )
            approve(f"/suppliers/status-requests/{request['id']}")
        return result

    reliable = supplier("ОфисТехника")
    problem = supplier("ТехноПоставка")
    candidate = supplier("Новый партнёр", False)
    request = create(
        f"/suppliers/{candidate['id']}/status-requests",
        {"status": "ACTIVE", "reason": "Заявка ожидает решения руководителя"},
    )

    def contract(sup):
        result = create(
            "/contracts",
            {
                "supplierId": sup["id"],
                "terms": {
                    "number": f"Д-{args.batch}-{sup['id'][:4]}",
                    "signedOn": day(),
                    "validFrom": day(-60),
                    "validTo": day(365),
                    "terms": "Оплата в BYN, поставка офисного оборудования, гарантия 12 месяцев.",
                },
            },
        )
        version = call("specialist", "GET", f"/contracts/{result['id']}/versions")[0]
        path = f"/contracts/versions/{version['id']}"
        create(path + "/submit", None)
        approve(path)
        return result

    contracts = {sup["id"]: contract(sup) for sup in (reliable, problem)}

    def order(sup, number, state="APPROVED", due=0):
        result = create(
            "/orders",
            {
                "number": f"ДЕМО-{args.batch}-{number}",
                "supplierId": sup["id"],
                "contractId": contracts[sup["id"]]["id"],
                "items": [
                    {
                        "productId": products[0]["id"],
                        "quantity": 10,
                        "unitPrice": 650,
                        "dueOn": day(due),
                    }
                ],
            },
        )
        version = call("specialist", "GET", f"/orders/{result['id']}/versions")[0]
        path = f"/orders/versions/{version['id']}"
        if state != "DRAFT":
            create(path + "/submit", None)
        if state in ("APPROVED", "REJECTED"):
            create(
                path + "/decision",
                {
                    "approve": state == "APPROVED",
                    "comment": "Проверены условия"
                    if state == "APPROVED"
                    else "Необходимо уточнить количество",
                },
                "manager",
            )
        return result, version

    def deliver(result, version, quantity, accepted):
        segment = call("specialist", "GET", f"/orders/versions/{version['id']}/lines")[
            0
        ]
        delivery = create(
            f"/fulfillment/orders/{result['id']}/deliveries",
            {
                "arrivedOn": day(),
                "externalNumber": result["number"],
                "items": [{"segmentId": segment["id"], "quantity": quantity}],
            },
        )
        path = f"/fulfillment/deliveries/{delivery['id']}"
        create(path + "/confirm", None)
        received = call("specialist", "GET", path + "/lines")[0]
        inspection = create(
            path + "/acceptances",
            {
                "inspectedOn": day(),
                "items": [
                    {
                        "deliveryLineId": received["id"],
                        "accepted": accepted,
                        "qualityRejected": quantity - accepted,
                        "otherRejected": 0,
                    }
                ],
            },
        )
        path = f"/fulfillment/acceptances/{inspection['id']}"
        create(path + "/confirm", None)
        return segment, received, call("specialist", "GET", path + "/lines")[0]

    for index in range(3):
        result, version = order(reliable, f"ИСПОЛНЕН-{index + 1}")
        deliver(result, version, 10, 10)
        create(
            f"/orders/{result['id']}/close",
            {"reason": "Поставка выполнена полностью"},
            "manager",
        )
    result, version = order(problem, "ЧАСТИЧНО")
    segment, received, accepted = deliver(result, version, 6, 4)
    claim = create(
        "/relationships/claims",
        {
            "number": f"ПР-{args.batch}",
            "supplierId": problem["id"],
            "orderLineId": segment["orderLineId"],
            "deliveryLineId": received["id"],
            "type": "QUALITY",
            "description": "Повреждение корпуса двух мониторов",
            "requirements": "Заменить повреждённые изделия",
            "responseDueOn": day(10),
        },
    )
    create(f"/relationships/claims/{claim['id']}/send", {"channel": "EMAIL"})
    create(f"/relationships/claims/{claim['id']}/begin-resolution", None)
    ret = create(
        f"/fulfillment/orders/{result['id']}/returns",
        {
            "returnedOn": day(),
            "reason": "Скрытый дефект после приёмки",
            "items": [
                {
                    "acceptanceLineId": accepted["id"],
                    "quantity": 1,
                    "defectDescription": "Нестабильная работа подсветки",
                }
            ],
        },
    )
    create(f"/fulfillment/returns/{ret['id']}/submit", None)
    approve(f"/fulfillment/returns/{ret['id']}")
    for state in ("DRAFT", "PENDING", "REJECTED"):
        order(reliable, state, state)
    for sup in (reliable, problem):
        create(
            "/relationships/interactions",
            {
                "supplierId": sup["id"],
                "channel": "PHONE",
                "subject": "Обсуждение поставки",
                "content": "Уточнили график и условия гарантии",
                "outcome": "Договорённости зафиксированы",
                "occurredAt": datetime.now(ZoneInfo("Europe/Minsk")).isoformat(),
            },
        )
    assessment = create(
        "/ratings/expert-assessments",
        {
            "supplierId": reliable["id"],
            "periodStart": day(-29),
            "periodEnd": day(),
            "applicableFrom": day(),
            "applicableTo": day(29),
            "score": 100,
            "justification": "Документы предоставляются вовремя, поставки выполнены полностью",
        },
    )
    path = f"/ratings/expert-assessments/{assessment['id']}"
    create(path + "/submit", None)
    approve(path)
    for sup, expected in (
        (reliable, "PUBLISHED"),
        (problem, "PRELIMINARY"),
        (candidate, "INSUFFICIENT_DATA"),
    ):
        rating = create(
            "/ratings/calculate",
            {"supplierId": sup["id"], "scope": "OVERALL"},
            "manager",
        )
        if rating["state"] != expected:
            raise RuntimeError(
                f"Ожидался рейтинг {expected}, получен {rating['state']}"
            )

    print("Создаются расширенные сценарии аналитики…", flush=True)
    manifest = {
        "batch": args.batch,
        "businessDate": day(),
        "logins": logins,
        "suppliers": [],
        "scenarios": {},
    }

    def calculate(sup, scope="OVERALL", category_id=None):
        payload = {"supplierId": sup["id"], "scope": scope}
        if category_id:
            payload["categoryId"] = category_id
        return create("/ratings/calculate", payload, "manager")

    def expert(sup, score=100, pending=False):
        result = create(
            "/ratings/expert-assessments",
            {
                "supplierId": sup["id"],
                "periodStart": day(-29),
                "periodEnd": day(),
                "applicableFrom": day(),
                "applicableTo": day(29),
                "score": score,
                "justification": "Демонстрационная оценка качества взаимодействия",
            },
        )
        path = f"/ratings/expert-assessments/{result['id']}"
        create(path + "/submit", None)
        if not pending:
            approve(path)
        return result

    for name, accepted_qty, expert_score, expected_band, due in (
        ("Стабильный партнёр", 7, 100, "ACCEPTABLE", 0),
        ("Поставщик с отклонениями", 3, 100, "ATTENTION", 0),
        ("Критический поставщик", 0, 0, "LOW", -5),
    ):
        sup = supplier(name)
        contracts[sup["id"]] = contract(sup)
        first_snapshot = calculate(sup)
        expert(sup, expert_score)
        orders_created = []
        for index in range(3):
            result, version = order(sup, f"{expected_band}-{index + 1}", due=due)
            deliver(result, version, 10, accepted_qty)
            orders_created.append(result["id"])
        rating = calculate(sup)
        if rating["state"] != "PUBLISHED" or rating["band"] != expected_band:
            raise RuntimeError(
                f"Неверный демонстрационный рейтинг {name}: {rating['state']} / {rating['band']}"
            )
        category_rating = calculate(sup, "CATEGORY", category["id"])
        manifest["suppliers"].append(
            {
                "id": sup["id"],
                "name": sup["name"],
                "band": expected_band,
                "ratingId": rating["id"],
                "score": rating["totalScore"],
                "categoryRatingId": category_rating["id"],
                "orders": orders_created,
                "initialSnapshotId": first_snapshot["id"],
            }
        )

    # Two published snapshots plus a category snapshot for history and comparison.
    calculate(reliable)
    category_rating = calculate(reliable, "CATEGORY", category["id"])
    manifest["suppliers"].append(
        {
            "id": reliable["id"],
            "name": reliable["name"],
            "band": "HIGH",
            "categoryRatingId": category_rating["id"],
        }
    )
    manifest["suppliers"].append(
        {"id": problem["id"], "name": problem["name"], "state": "PRELIMINARY"}
    )
    manifest["suppliers"].append(
        {"id": candidate["id"], "name": candidate["name"], "state": "INSUFFICIENT_DATA"}
    )

    missing = supplier("Без сохранённой оценки", False)
    manifest["suppliers"].append(
        {"id": missing["id"], "name": missing["name"], "state": "MISSING"}
    )
    # Enough rows for a second page; include all cooperation states.
    for index in range(7):
        extra = supplier(f"Резервный партнёр {index + 1}", False)
        if index < 2:
            request = create(
                f"/suppliers/{extra['id']}/status-requests",
                {
                    "status": "TERMINATED",
                    "reason": "Завершение знакомства с контрагентом",
                },
            )
            approve(f"/suppliers/status-requests/{request['id']}")
    suspended = supplier("Приостановленное сотрудничество")
    request = create(
        f"/suppliers/{suspended['id']}/status-requests",
        {
            "status": "SUSPENDED",
            "reason": "Проверка качества поставок",
        },
    )
    approve(f"/suppliers/status-requests/{request['id']}")

    # Preserve a published result followed by a latest preliminary one.
    history_supplier = supplier("История с предварительным результатом")
    contracts[history_supplier["id"]] = contract(history_supplier)
    expert(history_supplier)
    for index in range(3):
        result, version = order(history_supplier, f"ИСТОРИЯ-{index + 1}")
        deliver(result, version, 10, 10)
    published = calculate(history_supplier)
    result, version = order(history_supplier, "ИСТОРИЯ-НЕПРОВЕРЕНО", due=-2)
    segment = call("specialist", "GET", f"/orders/versions/{version['id']}/lines")[0]
    delivery = create(
        f"/fulfillment/orders/{result['id']}/deliveries",
        {
            "arrivedOn": day(),
            "externalNumber": result["number"],
            "items": [{"segmentId": segment["id"], "quantity": 5}],
        },
    )
    create(f"/fulfillment/deliveries/{delivery['id']}/confirm", None)
    latest = calculate(history_supplier)
    if published["state"] != "PUBLISHED" or latest["state"] != "PRELIMINARY":
        raise RuntimeError("История должна завершаться предварительным результатом")
    manifest["scenarios"]["history"] = {
        "supplierId": history_supplier["id"],
        "publishedId": published["id"],
        "latestId": latest["id"],
        "uninspectedDeliveryId": delivery["id"],
    }

    # Pending decisions across the supported workflows.
    pending_contract = create(
        "/contracts",
        {
            "supplierId": reliable["id"],
            "terms": {
                "number": f"ОЖИД-{args.batch}",
                "validFrom": day(-1),
                "validTo": day(90),
                "terms": "Ожидает независимого согласования",
            },
        },
    )
    cv = call("specialist", "GET", f"/contracts/{pending_contract['id']}/versions")[0]
    create(f"/contracts/versions/{cv['id']}/submit", None)
    pending_expert = expert(problem, pending=True)
    pending_return = create(
        f"/fulfillment/orders/{result['id']}/deliveries",
        {
            "arrivedOn": day(),
            "externalNumber": f"ВОЗВРАТ-{args.batch}",
            "items": [{"segmentId": segment["id"], "quantity": 2}],
        },
    )
    create(f"/fulfillment/deliveries/{pending_return['id']}/confirm", None)
    dl = call(
        "specialist", "GET", f"/fulfillment/deliveries/{pending_return['id']}/lines"
    )[0]
    inspection = create(
        f"/fulfillment/deliveries/{pending_return['id']}/acceptances",
        {
            "inspectedOn": day(),
            "items": [
                {
                    "deliveryLineId": dl["id"],
                    "accepted": 2,
                    "qualityRejected": 0,
                    "otherRejected": 0,
                }
            ],
        },
    )
    create(f"/fulfillment/acceptances/{inspection['id']}/confirm", None)
    al = call(
        "specialist", "GET", f"/fulfillment/acceptances/{inspection['id']}/lines"
    )[0]
    pending_ret = create(
        f"/fulfillment/orders/{result['id']}/returns",
        {
            "returnedOn": day(),
            "reason": "Ожидает решения руководителя",
            "items": [
                {
                    "acceptanceLineId": al["id"],
                    "quantity": 1,
                    "defectDescription": "Скрытый дефект",
                }
            ],
        },
    )
    create(f"/fulfillment/returns/{pending_ret['id']}/submit", None)
    correction = create(
        f"/fulfillment/deliveries/{delivery['id']}/correction",
        {
            "arrivedOn": day(),
            "reason": "Проверить исправление количества",
            "items": [{"approvedSegmentId": segment["id"], "quantity": 4}],
        },
    )
    create(f"/fulfillment/corrections/{correction['id']}/submit", None)

    # A supplier-requested extension keeps the old rating deadline.
    result, version = order(problem, "ПЕРЕНОС", due=-3)
    segment = call("specialist", "GET", f"/orders/versions/{version['id']}/lines")[0]
    revision = create(
        f"/orders/{result['id']}/reschedule",
        {
            "segmentKey": segment["segmentKey"],
            "newDueOn": day(7),
            "reason": "Перенос по инициативе поставщика",
        },
    )
    path = f"/orders/versions/{revision['id']}"
    create(path + "/submit", None)
    approve(path)
    manifest["scenarios"]["rescheduledOrderId"] = result["id"]
    manifest["scenarios"]["pendingCorrectionId"] = correction["id"]
    manifest["scenarios"]["pendingReturnId"] = pending_ret["id"]
    manifest["scenarios"]["pendingExpertId"] = pending_expert["id"]
    manifest["categoryId"] = category["id"]
    own_request = create(
        f"/suppliers/{missing['id']}/status-requests",
        {
            "status": "ACTIVE",
            "reason": "Заявка руководителя для проверки запрета самосогласования",
        },
        "manager",
    )
    manifest["scenarios"]["managerOwnRequestId"] = own_request["id"]

    # These checks also verify that the running backend includes the analytics MVP.
    portfolio = call("manager", "GET", "/analytics/portfolio")
    demo_rows = [row for row in portfolio if f"[DEMO {args.batch}]" in row["name"]]
    if len(demo_rows) <= 12:
        raise RuntimeError("Для проверки пагинации нужно больше 12 поставщиков")
    if not any(row["state"] is None for row in demo_rows):
        raise RuntimeError("Нет поставщика без расчёта")
    published_bands = {row["band"] for row in demo_rows if row["state"] == "PUBLISHED"}
    if published_bands != {"HIGH", "ACCEPTABLE", "ATTENTION", "LOW"}:
        raise RuntimeError("В портфеле отсутствует одна из четырёх групп рейтинга")
    summary = call("manager", "GET", "/analytics/operations")
    if summary["overdue"] < 1 or summary["uninspected"] < 1:
        raise RuntimeError("Не заполнены просрочки или непроверенные поступления")
    if not {
        "ORDER",
        "CONTRACT",
        "STATUS_REQUEST",
        "ASSESSMENT",
        "RETURN",
        "CORRECTION",
    } <= set(summary["pendingTypes"]):
        raise RuntimeError("Не заполнена очередь согласований")
    print(json.dumps(manifest, ensure_ascii=False, indent=2))
    print(
        "Готово: расширенный E2E-набор, все группы рейтинга, история, категории, просрочки и очередь согласований."
    )
    for role, login in logins.items():
        print(f"{role}: {login}")
    print("Используйте пароль демонстрационных сотрудников, заданный при запуске.")


if __name__ == "__main__":
    try:
        main()
    except (RuntimeError, URLError, TimeoutError, KeyboardInterrupt) as error:
        print(f"Заполнение остановлено: {error}", file=sys.stderr)
        sys.exit(1)
