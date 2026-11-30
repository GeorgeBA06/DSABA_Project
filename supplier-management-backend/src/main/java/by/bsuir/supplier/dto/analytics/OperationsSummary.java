package by.bsuir.supplier.dto.analytics;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;

public record OperationsSummary(
        LocalDate businessDate,
        Instant loadedAt,
        long activeSuppliers,
        long runningOrders,
        long overdue,
        long openClaims,
        long pending,
        long uninspected,
        Map<String, Long> orderStates,
        Map<String, Long> pendingTypes,
        List<WorkItem> urgent) {}
