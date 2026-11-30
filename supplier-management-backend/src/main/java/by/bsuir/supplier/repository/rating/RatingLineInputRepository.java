package by.bsuir.supplier.repository.rating;

import by.bsuir.supplier.entity.rating.RatingLineInput;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;
import java.util.UUID;

/** Type-safe persistence gateway. Business validation belongs to service transactions. */
public interface RatingLineInputRepository extends JpaRepository<RatingLineInput, UUID> {
    java.util.List<by.bsuir.supplier.entity.rating.RatingLineInput> findByRating_Id(
            java.util.UUID ratingId);

    @Query(
            """
            select i from RatingLineInput i
            join fetch i.orderVersionLine segment
            join fetch segment.orderVersion version
            join fetch version.order
            where i.rating.id = :ratingId
            order by i.id
            """)
    List<RatingLineInput> findExplanationInputs(@Param("ratingId") UUID ratingId);
}
