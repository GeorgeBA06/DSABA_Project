package by.bsuir.supplier;

import static org.junit.jupiter.api.Assertions.*;

import com.fasterxml.jackson.databind.*;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.net.URI;
import java.net.http.*;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.*;

/** Real HTTP -> JWT -> Controller -> Service -> JPA -> PostgreSQL smoke test. Requires Docker. */
@SpringBootTest(
        webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = {
            "JWT_PRIVATE_KEY_PATH=src/test/resources/jwt-test-private.pem",
            "JWT_PUBLIC_KEY_PATH=src/test/resources/jwt-test-public.pem",
            "BOOTSTRAP_ADMIN_LOGIN=stage4testadmin",
            "BOOTSTRAP_ADMIN_PASSWORD=stage4-strong-test-password-ONLY"
        })
@Testcontainers
class ApiSecurityWorkflowIT {
    private static final String JSON = "application/json";
    private static final String XLSX =
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

    @Container
    static final PostgreSQLContainer<?> pg =
            new PostgreSQLContainer<>("postgres:16-alpine")
                    .withDatabaseName("supplier_api_test")
                    .withUsername("supplier")
                    .withPassword("test_password");

    @DynamicPropertySource
    static void db(DynamicPropertyRegistry r) {
        r.add("spring.datasource.url", pg::getJdbcUrl);
        r.add("spring.datasource.username", pg::getUsername);
        r.add("spring.datasource.password", pg::getPassword);
    }

    @LocalServerPort int port;
    @Autowired ObjectMapper json;
    final HttpClient client = HttpClient.newHttpClient();

    record Result(int status, JsonNode body, byte[] bytes) {}

    Result call(String method, String path, Object request, String bearer) throws Exception {
        return call(method, path, request, bearer, JSON);
    }

    Result call(String method, String path, Object request, String bearer, String accept)
            throws Exception {
        HttpRequest.Builder b =
                HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + path))
                        .header("Accept", accept);
        if (bearer != null) b.header("Authorization", "Bearer " + bearer);
        if (request != null) b.header("Content-Type", JSON);
        byte[] payload = request == null ? new byte[0] : json.writeValueAsBytes(request);
        b.method(method, HttpRequest.BodyPublishers.ofByteArray(payload));
        HttpResponse<byte[]> resp = client.send(b.build(), HttpResponse.BodyHandlers.ofByteArray());
        JsonNode body = null;
        if (resp.headers().firstValue("Content-Type").orElse("").contains("json"))
            body = json.readTree(resp.body());
        return new Result(resp.statusCode(), body, resp.body());
    }

    String value(Result r, String field) {
        return r.body().get(field).asText();
    }

    String token(String login, String password) throws Exception {
        Result r =
                call(
                        "POST",
                        "/api/v1/auth/login",
                        Map.of("login", login, "password", password),
                        null);
        assertEquals(200, r.status());
        return value(r, "accessToken");
    }

    String createUser(String admin, String role) throws Exception {
        String login =
                "test-"
                        + role.toLowerCase(Locale.ROOT)
                        + "-"
                        + UUID.randomUUID().toString().substring(0, 10);
        Result r =
                call(
                        "POST",
                        "/api/v1/admin/users",
                        Map.of(
                                "login",
                                login,
                                "displayName",
                                role,
                                "password",
                                "strong-test-password-12345",
                                "roles",
                                List.of(role)),
                        admin);
        assertEquals(201, r.status());
        return login;
    }

    @Test
    void endToEndAuthenticatedProcurementAndReplayProtection() throws Exception {
        assertEquals(401, call("GET", "/api/v1/suppliers", null, null).status());
        String admin = token("stage4testadmin", "stage4-strong-test-password-ONLY");
        assertEquals(
                403,
                call("POST", "/api/v1/suppliers", Map.of("name", "Недоступно"), admin).status());
        String managerLogin = createUser(admin, "PROCUREMENT_MANAGER");
        String specialistLogin = createUser(admin, "PROCUREMENT_SPECIALIST");
        String manager = token(managerLogin, "strong-test-password-12345");
        String specialist = token(specialistLogin, "strong-test-password-12345");
        assertEquals(403, call("GET", "/api/v1/admin/users", null, specialist).status());
        assertEquals(401, call("GET", "/api/v1/analytics/portfolio", null, null).status());
        for (String endpoint :
                List.of(
                        "/portfolio",
                        "/operations",
                        "/work?kind=ORDERS",
                        "/ratings/" + UUID.randomUUID(),
                        "/comparison?ids=" + UUID.randomUUID() + "," + UUID.randomUUID(),
                        "/status-requests/" + UUID.randomUUID())) {
            assertEquals(403, call("GET", "/api/v1/analytics" + endpoint, null, admin).status());
        }
        assertEquals(0, call("GET", "/api/v1/analytics/portfolio", null, specialist).body().size());
        assertEquals(
                0,
                call("GET", "/api/v1/analytics/operations", null, manager)
                        .body()
                        .get("overdue")
                        .asInt());
        String suffix = UUID.randomUUID().toString().substring(0, 8);
        Result cat =
                call(
                        "POST",
                        "/api/v1/catalog/categories",
                        Map.of("code", "C" + suffix, "name", "Категория"),
                        manager);
        assertEquals(201, cat.status());
        Result unit =
                call(
                        "POST",
                        "/api/v1/catalog/units",
                        Map.of("code", "U" + suffix, "name", "Штуки"),
                        manager);
        assertEquals(201, unit.status());
        Result product =
                call(
                        "POST",
                        "/api/v1/catalog/products",
                        Map.of(
                                "sku",
                                "P" + suffix,
                                "name",
                                "Товар",
                                "categoryId",
                                value(cat, "id"),
                                "unitId",
                                value(unit, "id")),
                        specialist);
        assertEquals(201, product.status());
        Result supplier =
                call(
                        "POST",
                        "/api/v1/suppliers",
                        Map.of("name", "Поставщик " + suffix),
                        specialist);
        assertEquals(201, supplier.status());
        String supplierId = value(supplier, "id");
        assertEquals(
                200,
                call(
                                "POST",
                                "/api/v1/suppliers/" + supplierId + "/products",
                                Map.of("productId", value(product, "id")),
                                specialist)
                        .status());
        Result status =
                call(
                        "POST",
                        "/api/v1/suppliers/" + supplierId + "/status-requests",
                        Map.of("status", "ACTIVE", "reason", "Начало сотрудничества"),
                        specialist);
        assertEquals(201, status.status());
        String queue = "/api/v1/analytics/work?kind=PENDING&filter=STATUS_REQUEST";
        assertTrue(
                call("GET", queue, null, manager)
                        .body()
                        .get("items")
                        .get(0)
                        .get("canDecide")
                        .asBoolean());
        assertEquals(
                false,
                call("GET", queue, null, specialist)
                        .body()
                        .get("items")
                        .get(0)
                        .get("canDecide")
                        .asBoolean());
        assertEquals(
                200,
                call(
                                "POST",
                                "/api/v1/suppliers/status-requests/"
                                        + value(status, "id")
                                        + "/decision",
                                Map.of("approve", true, "comment", "Согласовано"),
                                manager)
                        .status());
        LocalDate today = LocalDate.now(ZoneId.of("Europe/Minsk"));
        Result contract =
                call(
                        "POST",
                        "/api/v1/contracts",
                        Map.of(
                                "supplierId",
                                supplierId,
                                "terms",
                                Map.of(
                                        "number",
                                        "C-" + suffix,
                                        "validFrom",
                                        today.minusDays(1).toString(),
                                        "validTo",
                                        today.plusDays(100).toString(),
                                        "terms",
                                        "Поставка товара")),
                        specialist);
        assertEquals(201, contract.status());
        String contractId = value(contract, "id");
        Result versions =
                call("GET", "/api/v1/contracts/" + contractId + "/versions", null, specialist);
        String contractVersionId = versions.body().get(0).get("id").asText();
        assertEquals(
                200,
                call(
                                "POST",
                                "/api/v1/contracts/versions/" + contractVersionId + "/submit",
                                null,
                                specialist)
                        .status());
        assertEquals(
                200,
                call(
                                "POST",
                                "/api/v1/contracts/versions/" + contractVersionId + "/decision",
                                Map.of("approve", true, "comment", "Зарегистрировано"),
                                manager)
                        .status());
        Result order =
                call(
                        "POST",
                        "/api/v1/orders",
                        Map.of(
                                "number",
                                "O-" + suffix,
                                "supplierId",
                                supplierId,
                                "contractId",
                                contractId,
                                "items",
                                List.of(
                                        Map.of(
                                                "productId",
                                                value(product, "id"),
                                                "quantity",
                                                10,
                                                "unitPrice",
                                                15,
                                                "dueOn",
                                                today.minusDays(1).toString()))),
                        specialist);
        assertEquals(201, order.status());
        String orderId = value(order, "id");
        Result orderVersions =
                call("GET", "/api/v1/orders/" + orderId + "/versions", null, specialist);
        String orderVersionId = orderVersions.body().get(0).get("id").asText();
        assertEquals(
                200,
                call(
                                "POST",
                                "/api/v1/orders/versions/" + orderVersionId + "/submit",
                                null,
                                specialist)
                        .status());
        assertEquals(
                200,
                call(
                                "POST",
                                "/api/v1/orders/versions/" + orderVersionId + "/decision",
                                Map.of("approve", true, "comment", "Одобрено"),
                                manager)
                        .status());
        String operations = "/api/v1/analytics/operations?supplierId=" + supplierId;
        String overdue = "/api/v1/analytics/work?kind=OVERDUE&supplierId=" + supplierId;
        JsonNode late = call("GET", overdue, null, specialist).body();
        assertEquals(1, late.get("totalElements").asInt());
        assertEquals(1, late.get("items").get(0).get("daysLate").asInt());
        assertEquals(10, late.get("items").get(0).get("remaining").asInt());

        JsonNode original =
                call(
                                "GET",
                                "/api/v1/orders/versions/" + orderVersionId + "/lines",
                                null,
                                specialist)
                        .body()
                        .get(0);
        Result rescheduled =
                call(
                        "POST",
                        "/api/v1/orders/" + orderId + "/reschedule",
                        Map.of(
                                "segmentKey",
                                original.get("segmentKey").asText(),
                                "newDueOn",
                                today.plusDays(2).toString(),
                                "reason",
                                "Запрос поставщика"),
                        specialist);
        assertEquals(200, rescheduled.status());
        String revision = "/api/v1/orders/versions/" + value(rescheduled, "id");
        assertEquals(200, call("POST", revision + "/submit", null, specialist).status());
        assertEquals(
                200,
                call(
                                "POST",
                                revision + "/decision",
                                Map.of("approve", true, "comment", "Согласовано"),
                                manager)
                        .status());
        JsonNode revised = call("GET", revision + "/lines", null, specialist).body().get(0);
        assertEquals(today.minusDays(1).toString(), revised.get("ratingDueOn").asText());
        assertEquals(0, call("GET", operations, null, manager).body().get("overdue").asInt());
        String segmentId = revised.get("id").asText();
        Result delivery =
                call(
                        "POST",
                        "/api/v1/fulfillment/orders/" + orderId + "/deliveries",
                        Map.of(
                                "arrivedOn",
                                today.toString(),
                                "items",
                                List.of(Map.of("segmentId", segmentId, "quantity", 10))),
                        specialist);
        assertEquals(201, delivery.status());
        String deliveryId = value(delivery, "id");
        assertEquals(
                200,
                call(
                                "POST",
                                "/api/v1/fulfillment/deliveries/" + deliveryId + "/confirm",
                                null,
                                specialist)
                        .status());
        assertEquals(
                1, call("GET", operations, null, specialist).body().get("uninspected").asInt());
        String deliveryLine =
                call(
                                "GET",
                                "/api/v1/fulfillment/deliveries/" + deliveryId + "/lines",
                                null,
                                specialist)
                        .body()
                        .get(0)
                        .get("id")
                        .asText();
        Result inspection =
                call(
                        "POST",
                        "/api/v1/fulfillment/deliveries/" + deliveryId + "/acceptances",
                        Map.of(
                                "inspectedOn",
                                today.toString(),
                                "items",
                                List.of(
                                        Map.of(
                                                "deliveryLineId",
                                                deliveryLine,
                                                "accepted",
                                                10,
                                                "qualityRejected",
                                                0,
                                                "otherRejected",
                                                0))),
                        specialist);
        assertEquals(201, inspection.status());
        assertEquals(
                200,
                call(
                                "POST",
                                "/api/v1/fulfillment/acceptances/"
                                        + value(inspection, "id")
                                        + "/confirm",
                                null,
                                specialist)
                        .status());
        String linked = "/api/v1/analytics/work?kind=";
        assertEquals(
                deliveryId,
                call("GET", linked + "DELIVERIES&filter=" + orderId, null, specialist)
                        .body()
                        .get("items")
                        .get(0)
                        .get("id")
                        .asText());
        assertEquals(
                value(inspection, "id"),
                call("GET", linked + "ACCEPTANCES&filter=" + deliveryId, null, manager)
                        .body()
                        .get("items")
                        .get(0)
                        .get("id")
                        .asText());
        Result rating =
                call(
                        "POST",
                        "/api/v1/ratings/calculate",
                        Map.of("supplierId", supplierId, "scope", "OVERALL"),
                        manager);
        assertEquals(200, rating.status());
        assertEquals("PRELIMINARY", value(rating, "state"));
        assertEquals(
                0, call("GET", operations, null, specialist).body().get("uninspected").asInt());
        String detail = "/api/v1/analytics/ratings/" + value(rating, "id");
        JsonNode saved = call("GET", detail, null, specialist).body();
        assertEquals("PRELIMINARY", saved.get("rating").get("state").asText());
        assertTrue(saved.get("rating").get("totalScore").isNull());
        assertEquals(0, saved.get("rating").get("timelinessScore").asInt());
        assertEquals(0.35, saved.get("rules").get("timeliness").asDouble());
        assertTrue(saved.get("reasons").has("minimumOrders"));
        assertEquals(orderId, saved.get("segments").get(0).get("orderId").asText());
        assertEquals(
                today.minusDays(1).toString(),
                saved.get("segments").get(0).get("ratingDueOn").asText());

        Result candidate =
                call("POST", "/api/v1/suppliers", Map.of("name", "Кандидат " + suffix), specialist);
        assertEquals(201, candidate.status());
        String ids = supplierId + "," + value(candidate, "id");
        JsonNode portfolio = call("GET", "/api/v1/analytics/portfolio", null, specialist).body();
        assertEquals(2, portfolio.size());
        assertEquals(
                1,
                call("GET", "/api/v1/analytics/comparison?ids=" + ids, null, specialist)
                        .body()
                        .size());
        assertEquals(
                0,
                call(
                                "GET",
                                "/api/v1/analytics/comparison?ids="
                                        + ids
                                        + "&categoryId="
                                        + value(cat, "id"),
                                null,
                                manager)
                        .body()
                        .size());
        assertEquals(
                422,
                call("GET", "/api/v1/analytics/comparison?ids=" + supplierId, null, specialist)
                        .status());
        assertEquals(
                422,
                call(
                                "GET",
                                "/api/v1/analytics/comparison?ids=" + supplierId + "," + supplierId,
                                null,
                                manager)
                        .status());
        assertEquals(
                422,
                call(
                                "GET",
                                "/api/v1/analytics/comparison?ids="
                                        + ids
                                        + ","
                                        + UUID.randomUUID()
                                        + ","
                                        + UUID.randomUUID()
                                        + ","
                                        + UUID.randomUUID(),
                                null,
                                manager)
                        .status());
        assertEquals(406, call("GET", "/api/v1/reports/suppliers.xlsx", null, manager).status());
        Result exported = call("GET", "/api/v1/reports/suppliers.xlsx", null, manager, XLSX);
        assertEquals(200, exported.status());
        assertEquals('P', exported.bytes()[0]);
        assertEquals('K', exported.bytes()[1]);
        Result loggedIn =
                call(
                        "POST",
                        "/api/v1/auth/login",
                        Map.of("login", specialistLogin, "password", "strong-test-password-12345"),
                        null);
        String refresh = value(loggedIn, "refreshToken");
        Result rotated =
                call("POST", "/api/v1/auth/refresh", Map.of("refreshToken", refresh), null);
        assertEquals(200, rotated.status());
        assertEquals(
                401,
                call("POST", "/api/v1/auth/refresh", Map.of("refreshToken", refresh), null)
                        .status());
        assertEquals(
                401,
                call("GET", "/api/v1/suppliers", null, value(rotated, "accessToken")).status());
    }
}
