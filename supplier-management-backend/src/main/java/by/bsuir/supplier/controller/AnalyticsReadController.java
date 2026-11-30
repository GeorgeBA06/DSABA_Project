package by.bsuir.supplier.controller;

import by.bsuir.supplier.dto.PageResponse;
import by.bsuir.supplier.dto.analytics.OperationsSummary;
import by.bsuir.supplier.dto.analytics.PortfolioRow;
import by.bsuir.supplier.dto.analytics.RatingExplanation;
import by.bsuir.supplier.dto.analytics.WorkItem;
import by.bsuir.supplier.dto.response.SupplierRatingView;
import by.bsuir.supplier.dto.response.SupplierStatusRequestView;
import by.bsuir.supplier.service.query.DashboardAnalytics;
import by.bsuir.supplier.service.query.OperationsQueries;
import by.bsuir.supplier.service.query.RatingQueries;
import by.bsuir.supplier.service.query.SupplierQueries;

import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.UUID;

@RestController
@RequestMapping("/api/v1/analytics")
public class AnalyticsReadController {
    private final DashboardAnalytics dashboard;
    private final RatingQueries ratings;

    private final OperationsQueries operations;
    private final SupplierQueries suppliers;

    public AnalyticsReadController(
            DashboardAnalytics dashboard,
            RatingQueries ratings,
            OperationsQueries operations,
            SupplierQueries suppliers) {
        this.operations = operations;
        this.suppliers = suppliers;
        this.dashboard = dashboard;
        this.ratings = ratings;
    }

    @GetMapping("/portfolio")
    public List<PortfolioRow> portfolio(Authentication actor) {
        return dashboard.portfolio(ApiActor.id(actor));
    }

    @GetMapping("/ratings/{id}")
    public RatingExplanation rating(Authentication actor, @PathVariable UUID id) {
        return ratings.explanation(ApiActor.id(actor), id);
    }

    @GetMapping("/comparison")
    public List<SupplierRatingView> comparison(
            Authentication actor,
            @RequestParam List<UUID> ids,
            @RequestParam(required = false) UUID categoryId) {
        return ratings.comparison(ApiActor.id(actor), ids, categoryId);
    }

    @GetMapping("/operations")
    public OperationsSummary operations(
            Authentication actor, @RequestParam(required = false) UUID supplierId) {
        return operations.summary(ApiActor.id(actor), supplierId);
    }

    @GetMapping("/work")
    public PageResponse<WorkItem> work(
            Authentication actor,
            @RequestParam(required = false) UUID supplierId,
            @RequestParam String kind,
            @RequestParam(defaultValue = "") String filter,
            @RequestParam(defaultValue = "0") int page) {
        return operations.work(ApiActor.id(actor), supplierId, kind, filter, page);
    }

    @GetMapping("/status-requests/{id}")
    public SupplierStatusRequestView statusRequest(Authentication actor, @PathVariable UUID id) {
        return suppliers.getSupplierStatusRequest(ApiActor.id(actor), id);
    }
}
