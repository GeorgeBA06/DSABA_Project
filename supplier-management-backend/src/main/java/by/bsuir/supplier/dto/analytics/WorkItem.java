package by.bsuir.supplier.dto.analytics;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.UUID;

public record WorkItem(
        UUID id,
        UUID orderId,
        String type,
        String title,
        String supplier,
        String state,
        LocalDate dueOn,
        BigDecimal remaining,
        String unit,
        Integer daysLate,
        boolean canDecide) {}
