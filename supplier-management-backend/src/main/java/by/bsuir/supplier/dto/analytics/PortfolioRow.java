package by.bsuir.supplier.dto.analytics;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.UUID;

public record PortfolioRow(
        UUID supplierId,
        String name,
        String status,
        UUID ratingId,
        String state,
        BigDecimal score,
        String band,
        Instant calculatedAt,
        Integer orderCount,
        Integer lineCount) {}
