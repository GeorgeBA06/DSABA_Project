#!/usr/bin/env python3
"""Populate a development database through the SupplierHub API (Python 3.9+)."""

import argparse
import getpass
import json
import os
import re
import sys
import uuid
from collections import Counter
from datetime import datetime, timedelta
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import Request, build_opener, ProxyHandler
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError


from seed_catalog import ASSORTMENTS, CATEGORIES, PRODUCTS, SUPPLIERS, UNITS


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
        now = datetime.now(ZoneInfo("Europe/Minsk"))
        today = now.date()
    except ZoneInfoNotFoundError:
        parser.error("Установите часовые пояса: py -3 -m pip install tzdata")
    admin_password = os.environ.get("DEMO_ADMIN_PASSWORD") or getpass.getpass(
        "Пароль администратора: "
    )
    demo_password = os.environ.get("DEMO_USER_PASSWORD") or getpass.getpass(
        "Пароль сотрудников учебного набора: "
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

    staff = {
        "specialist": ("anna.kovaleva", "Анна Ковалёва", "PROCUREMENT_SPECIALIST"),
        "manager": ("mikhail.lis", "Михаил Лис", "PROCUREMENT_MANAGER"),
    }
    logins = {role: f"{employee[0]}.{args.batch}" for role, employee in staff.items()}

    def paginate(who, path):
        page = 0
        while True:
            result = call(who, "GET", f"{path}?page={page}&size=100")
            yield from result["items"]
            page += 1
            if page >= result["totalPages"]:
                return

    existing_logins = {*logins.values(), f"demo.specialist.{args.batch}"}
    if any(
        user["login"] in existing_logins for user in paginate("admin", "/admin/users")
    ):
        raise RuntimeError(
            "Этот набор уже существует или был создан частично. Выберите новый --batch."
        )
    print(f"Создаётся закупочный набор {args.batch}", flush=True)
    for role, (_, name, code) in staff.items():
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

    def day(offset=0):
        return (today + timedelta(days=offset)).isoformat()

    def create(path, body, who="specialist"):
        return call(who, "POST", path, body)

    serials = Counter()

    def number(series):
        serials[series] += 1
        return f"{series}-{today.year}-{args.batch}-{serials[series]:03d}"

    def approve(path):
        return create(
            path + "/decision",
            {"approve": True, "comment": "Условия проверены, согласовано"},
            "manager",
        )

    def sync_catalog(path, key, payloads):
        existing = {row[key]: row for row in paginate("manager", path)}
        result = {}
        for payload in payloads:
            code = payload[key]
            row = existing.get(code)
            if row is None:
                row = create(path, payload, "manager")
            elif not row["active"] or any(
                row[field] != value for field, value in payload.items()
            ):
                raise RuntimeError(
                    f"В справочнике {path} код {code} занят другой или неактивной записью"
                )
            result[code] = row["id"]
        return result

    units = sync_catalog(
        "/catalog/units",
        "code",
        ({"code": code, "name": name} for code, name in UNITS.items()),
    )
    categories = sync_catalog(
        "/catalog/categories",
        "code",
        ({"code": item.code, "name": item.name} for item in CATEGORIES),
    )
    products = sync_catalog(
        "/catalog/products",
        "sku",
        (
            {
                "sku": item.sku,
                "name": item.name,
                "categoryId": categories[category.code],
                "unitId": units[item.unit],
            }
            for category in CATEGORIES
            for item in category.products
        ),
    )

    suppliers = {}
    assortments = {}
    contracts = {}
    status_reasons = {
        "ACTIVE": "Проверены коммерческое предложение, реквизиты и условия поставки",
        "SUSPENDED": "Закупки приостановлены до завершения проверки условий поставки",
        "TERMINATED": "Соглашение истекло, дальнейшие закупки не планируются",
    }

    def change_status(sup, status):
        request = create(
            f"/suppliers/{sup['id']}/status-requests",
            {"status": status, "reason": status_reasons[status]},
        )
        approve(f"/suppliers/status-requests/{request['id']}")

    def supplier(key):
        profile = SUPPLIERS[key]
        result = create(
            "/suppliers",
            {
                "name": profile.name,
                "contactName": profile.contact,
                "email": f"sales@{profile.mailbox}.example",
                "address": f"г. {profile.city}, {profile.street}",
            },
        )
        sid = result["id"]
        suppliers[key] = result
        assortments[sid] = ASSORTMENTS[profile.category]
        for index, sku in enumerate(assortments[sid], 1):
            create(
                f"/suppliers/{sid}/products",
                {
                    "productId": products[sku],
                    "supplierItemCode": f"{profile.mailbox.upper()}-{index:03d}",
                },
            )
        if profile.status != "CANDIDATE":
            change_status(result, "ACTIVE")
        return result

    reliable = supplier("arden")
    problem = supplier("vector")
    candidate = supplier("pixel")
    request = create(
        f"/suppliers/{candidate['id']}/status-requests",
        {
            "status": "ACTIVE",
            "reason": "Получены документы и предложение на поставку периферии",
        },
    )

    def contract(sup):
        result = create(
            "/contracts",
            {
                "supplierId": sup["id"],
                "terms": {
                    "number": number("ДП"),
                    "signedOn": day(-85),
                    "validFrom": day(-84),
                    "validTo": day(365),
                    "terms": (
                        "Поставка по согласованным спецификациям на склад покупателя. "
                        "Цены в BYN с НДС. Оплата в течение 15 рабочих дней после приёмки. "
                        "Поставщик передаёт накладную и документы о качестве, если они обязательны."
                    ),
                },
            },
        )
        version = call("specialist", "GET", f"/contracts/{result['id']}/versions")[0]
        path = f"/contracts/versions/{version['id']}"
        create(path + "/submit", None)
        approve(path)
        return result

    for sup in (reliable, problem):
        contracts[sup["id"]] = contract(sup)

    def order_item(sku, quantity, due):
        return {
            "productId": products[sku],
            "quantity": quantity,
            "unitPrice": PRODUCTS[sku].price,
            "dueOn": day(due),
        }

    def order(sup, state="APPROVED", due=0, items=None):
        result = create(
            "/orders",
            {
                "number": number("ЗК"),
                "supplierId": sup["id"],
                "contractId": contracts[sup["id"]]["id"],
                "items": items or [order_item(assortments[sup["id"]][0], 10, due)],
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
                    "comment": "Подтверждены сроки, объём и условия оплаты"
                    if state == "APPROVED"
                    else "Количество превышает согласованную потребность подразделения",
                },
                "manager",
            )
        return result, version

    def segments(version):
        return call("specialist", "GET", f"/orders/versions/{version['id']}/lines")

    def receive(result, quantities, arrived=0):
        delivery = create(
            f"/fulfillment/orders/{result['id']}/deliveries",
            {
                "arrivedOn": day(arrived),
                "externalNumber": number("ТН"),
                "items": [
                    {"segmentId": segment["id"], "quantity": quantity}
                    for segment, quantity in quantities
                ],
            },
        )
        create(f"/fulfillment/deliveries/{delivery['id']}/confirm", None)
        return delivery

    def inspect(delivery, quantities, inspected=0):
        path = f"/fulfillment/deliveries/{delivery['id']}"
        received = call("specialist", "GET", path + "/lines")
        inspection = create(
            path + "/acceptances",
            {
                "inspectedOn": day(inspected),
                "items": [
                    {
                        "deliveryLineId": line["id"],
                        "accepted": quantities[line["orderVersionLineId"]],
                        "qualityRejected": line["quantity"]
                        - quantities[line["orderVersionLineId"]],
                        "otherRejected": 0,
                        "reason": "Повреждение товара при перевозке"
                        if line["quantity"] > quantities[line["orderVersionLineId"]]
                        else None,
                    }
                    for line in received
                ],
            },
        )
        path = f"/fulfillment/acceptances/{inspection['id']}"
        create(path + "/confirm", None)
        return received, call("specialist", "GET", path + "/lines")

    def deliver(result, version, quantity, accepted, arrived=0):
        segment = segments(version)[0]
        delivery = receive(result, [(segment, quantity)], arrived)
        received, inspected = inspect(delivery, {segment["id"]: accepted}, arrived)
        return segment, received[0], inspected[0]

    for due in (-63, -32, -11):
        result, version = order(reliable, due=due)
        deliver(result, version, 10, 10, arrived=due - 1)
        create(
            f"/orders/{result['id']}/close",
            {"reason": "Поставка выполнена полностью"},
            "manager",
        )
    result, version = order(problem, due=-4)
    segment, received, accepted = deliver(result, version, 6, 4, arrived=-2)
    claim = create(
        "/relationships/claims",
        {
            "number": number("ПР"),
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
        order(reliable, state, due=12)

    def contact(sup, channel, subject, content, outcome, days_ago):
        return create(
            "/relationships/interactions",
            {
                "supplierId": sup["id"],
                "channel": channel,
                "subject": subject,
                "content": content,
                "outcome": outcome,
                "occurredAt": (now - timedelta(days=days_ago)).isoformat(),
            },
        )

    contact(
        reliable,
        "EMAIL",
        "График поставки мониторов",
        "Получено подтверждение наличия партии на складе поставщика.",
        "Накладная будет направлена за день до отгрузки.",
        12,
    )
    contact(
        problem,
        "PHONE",
        "Замена повреждённых мониторов",
        "Переданы номера изделий и фотографии дефектов.",
        "Поставщик проверяет наличие изделий на замену.",
        1,
    )

    def calculate(sup, scope="OVERALL", category_id=None):
        payload = {"supplierId": sup["id"], "scope": scope}
        if category_id:
            payload["categoryId"] = category_id
        return create("/ratings/calculate", payload, "manager")

    def expert(sup, score=100, pending=False, justification=None):
        result = create(
            "/ratings/expert-assessments",
            {
                "supplierId": sup["id"],
                "periodStart": day(-29),
                "periodEnd": day(),
                "applicableFrom": day(),
                "applicableTo": day(29),
                "score": score,
                "justification": justification
                or (
                    "Менеджер подтверждает заявки в день получения. "
                    "Отгрузочные документы предоставляются без дополнительных запросов."
                    if score >= 80
                    else (
                        "Были задержки с подтверждением заявок и передачей документов."
                        if score
                        else "Поставщик не подтверждал заявки и не предоставлял документы по запросу."
                    )
                ),
            },
        )
        path = f"/ratings/expert-assessments/{result['id']}"
        create(path + "/submit", None)
        if not pending:
            approve(path)
        return result

    expert(
        reliable,
        justification="Документы предоставляются вовремя, поставки выполнены полностью.",
    )
    for sup, expected in (
        (reliable, "PUBLISHED"),
        (problem, "PRELIMINARY"),
        (candidate, "INSUFFICIENT_DATA"),
    ):
        rating = calculate(sup)
        if rating["state"] != expected:
            raise RuntimeError(
                f"Ожидался рейтинг {expected}, получен {rating['state']}"
            )

    print("Создаются рейтинги и документы на согласовании…", flush=True)
    manifest = {
        "batch": args.batch,
        "businessDate": day(),
        "logins": logins,
        "scenarios": {
            "qualityClaimId": claim["id"],
            "confirmedReturnId": ret["id"],
            "candidateRequestId": request["id"],
        },
    }

    for key, accepted_qty, expert_score, expected_band in (
        ("sfera", 7, 100, "ACCEPTABLE"),
        ("remix", 3, 100, "ATTENTION"),
        ("nord", 0, 0, "LOW"),
    ):
        sup = supplier(key)
        contracts[sup["id"]] = contract(sup)
        first_snapshot = calculate(sup)
        expert(sup, expert_score)
        orders_created = []
        for due in (-47, -24, -8):
            result, version = order(sup, due=due)
            arrived = due + 4 if expected_band == "LOW" else due
            deliver(result, version, 10, accepted_qty, arrived)
            orders_created.append(result["id"])
        rating = calculate(sup)
        if rating["state"] != "PUBLISHED" or rating["band"] != expected_band:
            raise RuntimeError(
                f"Неверный рейтинг {sup['name']}: {rating['state']} / {rating['band']}"
            )
        category_rating = calculate(sup, "CATEGORY", categories["IT"])
        manifest["scenarios"].setdefault("ratingExamples", {})[expected_band] = {
            "supplierId": sup["id"],
            "ratingId": rating["id"],
            "categoryRatingId": category_rating["id"],
            "orders": orders_created,
            "initialSnapshotId": first_snapshot["id"],
        }

    # Two published snapshots plus a category snapshot for history and comparison.
    rating = calculate(reliable)
    category_rating = calculate(reliable, "CATEGORY", categories["IT"])
    manifest["scenarios"]["ratingExamples"]["HIGH"] = {
        "supplierId": reliable["id"],
        "ratingId": rating["id"],
        "categoryRatingId": category_rating["id"],
    }

    missing = supplier("forma")
    suspended = supplier("orion")
    change_status(suspended, "SUSPENDED")

    # Preserve a published result followed by a latest preliminary one.
    history_supplier = supplier("line")
    contracts[history_supplier["id"]] = contract(history_supplier)
    expert(history_supplier)
    for due in (-60, -35, -13):
        result, version = order(history_supplier, due=due)
        deliver(result, version, 10, 10, arrived=due)
    published = calculate(history_supplier)
    result, version = order(history_supplier, due=-2)
    segment = segments(version)[0]
    delivery = receive(result, [(segment, 5)])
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
                "number": number("ДП"),
                "validFrom": day(-1),
                "validTo": day(90),
                "terms": "Дополнительная поставка техники. Оплата по накладной в течение 10 рабочих дней.",
            },
        },
    )
    cv = call("specialist", "GET", f"/contracts/{pending_contract['id']}/versions")[0]
    create(f"/contracts/versions/{cv['id']}/submit", None)
    pending_expert = expert(
        problem,
        score=75,
        pending=True,
        justification="Поставщик вышел на связь, но пока не подтвердил срок замены повреждённых мониторов.",
    )
    arrival = receive(result, [(segment, 2)])
    _, acceptance_lines = inspect(arrival, {segment["id"]: 2})
    al = acceptance_lines[0]
    pending_ret = create(
        f"/fulfillment/orders/{result['id']}/returns",
        {
            "returnedOn": day(),
            "reason": "Намокание бумаги обнаружено при вскрытии упаковки",
            "items": [
                {
                    "acceptanceLineId": al["id"],
                    "quantity": 1,
                    "defectDescription": "Деформация листов и следы влаги на торце пачки",
                }
            ],
        },
    )
    create(f"/fulfillment/returns/{pending_ret['id']}/submit", None)
    correction = create(
        f"/fulfillment/deliveries/{delivery['id']}/correction",
        {
            "arrivedOn": day(),
            "reason": "По накладной и складскому пересчёту поступили четыре упаковки вместо пяти",
            "items": [{"approvedSegmentId": segment["id"], "quantity": 4}],
        },
    )
    create(f"/fulfillment/corrections/{correction['id']}/submit", None)

    # A supplier-requested extension keeps the old rating deadline.
    result, version = order(problem, due=-3)
    segment = call("specialist", "GET", f"/orders/versions/{version['id']}/lines")[0]
    revision = create(
        f"/orders/{result['id']}/reschedule",
        {
            "segmentKey": segment["segmentKey"],
            "newDueOn": day(7),
            "reason": "Поставщик сообщил о задержке поступления партии от дистрибьютора",
        },
    )
    path = f"/orders/versions/{revision['id']}"
    create(path + "/submit", None)
    approve(path)
    manifest["scenarios"]["rescheduledOrderId"] = result["id"]
    manifest["scenarios"]["pendingCorrectionId"] = correction["id"]
    manifest["scenarios"]["pendingReturnId"] = pending_ret["id"]
    manifest["scenarios"]["pendingExpertId"] = pending_expert["id"]
    manifest["scenarios"]["pendingContractId"] = pending_contract["id"]
    own_request = create(
        f"/suppliers/{missing['id']}/status-requests",
        {
            "status": "ACTIVE",
            "reason": "Проверено коммерческое предложение по бумаге и канцтоварам",
        },
        "manager",
    )
    manifest["scenarios"]["managerOwnRequestId"] = own_request["id"]

    print("Создаётся история закупок по остальным направлениям…", flush=True)
    category_names = {category.code: category.name for category in CATEGORIES}
    for index, key in enumerate(SUPPLIERS):
        if key in suppliers:
            continue
        profile = SUPPLIERS[key]
        sup = supplier(key)
        if profile.status == "CANDIDATE":
            contact(
                sup,
                "EMAIL",
                "Запрос коммерческого предложения",
                f"Запрошены цены и сроки по направлению «{category_names[profile.category]}».",
                "Ожидается предложение с условиями оплаты и доставки.",
                3,
            )
            continue

        contracts[sup["id"]] = contract(sup)
        sku_list = assortments[sup["id"]]
        for sequence, base_due in enumerate((-71, -46, -21)):
            due = base_due + index % 8
            order_skus = (sku_list[sequence], sku_list[(sequence + 2) % len(sku_list)])
            items = [
                order_item(sku, PRODUCTS[sku].lot * (1 + (index + sequence) % 2), due)
                for sku in order_skus
            ]
            ordered, version = order(sup, items=items)
            lines = segments(version)
            # Some suppliers missed a delivery window or supplied less than requested.
            is_late = index % 4 == 0 and sequence == 1
            is_short = index % 5 == 0 and sequence == 2
            quantities = [
                (line, line["quantity"] // 2 if is_short else line["quantity"])
                for line in lines
            ]
            arrived = due + 3 if is_late else due - 1
            receipt = receive(ordered, quantities, arrived)
            inspect(receipt, {line["id"]: qty for line, qty in quantities}, arrived + 1)
            if not is_short:
                create(
                    f"/orders/{ordered['id']}/close",
                    {"reason": "Все позиции получены и приняты складом"},
                    "manager",
                )

        contact(
            sup,
            "MEETING" if index % 3 == 0 else "EMAIL",
            "Сверка графика и условий поставки",
            "Обсудили комплект документов и резерв товара под следующий заказ.",
            "Поставщик подтвердил контакт для согласования отгрузок.",
            6 + index % 9,
        )
        expert(
            sup, score=75 if index % 4 == 0 or index % 5 == 0 or index % 3 == 0 else 100
        )
        calculate(sup)
        if index % 3 != 0:
            calculate(sup, "CATEGORY", categories[profile.category])
        if profile.status != "ACTIVE":
            change_status(sup, profile.status)
            continue

        next_sku = sku_list[-1]
        next_qty = PRODUCTS[next_sku].lot
        due = -2 if index % 3 == 0 else 5 + index % 17
        ordered, version = order(sup, items=[order_item(next_sku, next_qty, due)])
        if index % 6 == 0:
            # Register the first batch and leave the outstanding balance visible.
            segment = segments(version)[0]
            qty = next_qty // 2
            receipt = receive(ordered, [(segment, qty)])
            if index % 12 != 0:
                inspect(receipt, {segment["id"]: qty})
        if index % 5 == 1:
            order(sup, state="DRAFT", items=[order_item(next_sku, next_qty, 24)])

    def shortage_claim(key, state):
        sup = suppliers[key]
        sku = assortments[sup["id"]][0]
        qty = PRODUCTS[sku].lot
        ordered, version = order(sup, items=[order_item(sku, qty, -6)])
        segment = segments(version)[0]
        receipt = receive(ordered, [(segment, qty // 2)], -5)
        received, _ = inspect(receipt, {segment["id"]: qty // 2}, -4)
        issue = create(
            "/relationships/claims",
            {
                "number": number("ПР"),
                "supplierId": sup["id"],
                "orderLineId": segment["orderLineId"],
                "deliveryLineId": received[0]["id"],
                "type": "SHORTAGE",
                "description": f"При пересчёте партии по накладной {receipt['externalNumber']} обнаружена недопоставка.",
                "requirements": "Подтвердить дату отгрузки недостающего количества.",
                "responseDueOn": day(5),
            },
        )
        path = f"/relationships/claims/{issue['id']}"
        if state != "DRAFT":
            create(path + "/send", {"channel": "EMAIL"})
        if state == "CLOSED":
            create(path + "/begin-resolution", None)
            remaining = qty - qty // 2
            additional = receive(ordered, [(segment, remaining)])
            inspect(additional, {segment["id"]: remaining})
            create(
                path + "/resolve",
                {
                    "result": "FULL",
                    "remedy": "ADDITIONAL_DELIVERY",
                    "description": f"Недостающее количество принято по накладной {additional['externalNumber']}.",
                },
            )
            create(
                f"/orders/{ordered['id']}/close",
                {
                    "reason": "Недостающее количество доставлено, претензия урегулирована"
                },
                "manager",
            )
        return issue["id"]

    manifest["scenarios"]["shortageClaims"] = {
        state: shortage_claim(key, state)
        for key, state in (("gran", "CLOSED"), ("atlas", "SENT"), ("lotos", "DRAFT"))
    }

    # These checks also verify that the running backend includes the analytics MVP.
    portfolio = call("manager", "GET", "/analytics/portfolio")
    seeded_ids = {sup["id"] for sup in suppliers.values()}
    rows = {
        row["supplierId"]: row for row in portfolio if row["supplierId"] in seeded_ids
    }
    if rows.keys() != seeded_ids:
        raise RuntimeError("В аналитике отображаются не все поставщики набора")
    statuses = {row["status"] for row in rows.values()}
    if statuses != {"ACTIVE", "CANDIDATE", "SUSPENDED", "TERMINATED"}:
        raise RuntimeError("В аналитике отображаются не все статусы сотрудничества")
    states = {row["state"] for row in rows.values()}
    if states != {"PUBLISHED", "PRELIMINARY", "INSUFFICIENT_DATA", None}:
        raise RuntimeError("В аналитике отображаются не все состояния рейтинга")
    published_bands = {
        row["band"] for row in rows.values() if row["state"] == "PUBLISHED"
    }
    if published_bands != {"HIGH", "ACCEPTABLE", "ATTENTION", "LOW"}:
        raise RuntimeError("В портфеле отсутствует одна из четырёх групп рейтинга")
    summary = call(
        "manager", "GET", f"/analytics/operations?supplierId={history_supplier['id']}"
    )
    if summary["overdue"] < 1 or summary["uninspected"] < 1:
        raise RuntimeError("Не заполнены просрочки или непроверенные поступления")
    if not {
        "ORDER",
        "CONTRACT",
        "STATUS_REQUEST",
        "ASSESSMENT",
        "RETURN",
        "CORRECTION",
    } <= set(call("manager", "GET", "/analytics/operations")["pendingTypes"]):
        raise RuntimeError("Не заполнена очередь согласований")
    manifest["catalog"] = {
        "categories": categories,
        "units": units,
        "products": products,
    }
    manifest["suppliers"] = [
        {
            "id": sup["id"],
            "name": sup["name"],
            "category": SUPPLIERS[key].category,
            "status": rows[sup["id"]]["status"],
            "ratingState": rows[sup["id"]]["state"],
            "ratingId": rows[sup["id"]]["ratingId"],
            "band": rows[sup["id"]]["band"],
            "score": rows[sup["id"]]["score"],
        }
        for key, sup in suppliers.items()
    ]
    print(json.dumps(manifest, ensure_ascii=False, indent=2))
    print(
        f"Готово. Поставщики — {len(suppliers)}, категории — {len(categories)}, "
        f"товары — {len(products)}, договоры — {serials['ДП']}, заказы — {serials['ЗК']}, "
        f"поступления — {serials['ТН']}, претензии — {serials['ПР']}."
    )
    for role, login in logins.items():
        print(f"{role}: {login}")
    print("Используйте пароль сотрудников, заданный при запуске.")


if __name__ == "__main__":
    try:
        main()
    except (RuntimeError, URLError, TimeoutError, KeyboardInterrupt) as error:
        print(f"Заполнение остановлено: {error}", file=sys.stderr)
        sys.exit(1)
