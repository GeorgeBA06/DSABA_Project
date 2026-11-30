package by.bsuir.supplier.dto.analytics;

import by.bsuir.supplier.dto.response.ExpertAssessmentView;
import by.bsuir.supplier.dto.response.RatingLineInputView;
import by.bsuir.supplier.dto.response.SupplierRatingView;

import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;

public record RatingExplanation(
        SupplierRatingView rating,
        String supplierName,
        String categoryName,
        Map<String, Object> rules,
        Map<String, Object> reasons,
        ExpertAssessmentView expert,
        List<Segment> segments) {

    public record Segment(
            RatingLineInputView input,
            UUID orderId,
            String orderNumber,
            String segmentKey,
            String product,
            String category,
            String unit,
            LocalDate ratingDueOn) {}
}
