package by.bsuir.supplier.service.query;

import by.bsuir.supplier.dto.analytics.PortfolioRow;
import by.bsuir.supplier.entity.enums.RoleCode;
import by.bsuir.supplier.service.auth.ActorAccess;
import by.bsuir.supplier.service.common.BusinessException;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;

@Service
public class DashboardAnalytics {
    private static final int PORTFOLIO_LIMIT = 10_000;

    private final ActorAccess access;
    private final JdbcTemplate jdbc;

    public DashboardAnalytics(ActorAccess access, JdbcTemplate jdbc) {
        this.access = access;
        this.jdbc = jdbc;
    }

    @Transactional(readOnly = true)
    public List<PortfolioRow> portfolio(UUID actorId) {
        access.requireRole(actorId, RoleCode.PROCUREMENT_SPECIALIST, RoleCode.PROCUREMENT_MANAGER);
        List<PortfolioRow> rows =
                jdbc.query(
                        """
                select s.id, s.name, s.status, r.id as rating_id, r.state, r.total_score,
                       r.band, r.created_at, r.order_count, r.line_count
                from suppliers s
                left join lateral (
                    select id, state, total_score, band, created_at, order_count, line_count
                    from supplier_ratings
                    where supplier_id = s.id and scope = 'OVERALL'
                    order by created_at desc, as_of_at desc, id desc
                    limit 1
                ) r on true
                order by s.id
                limit ?
                """,
                        (rs, index) -> {
                            var calculatedAt = rs.getObject("created_at", OffsetDateTime.class);
                            return new PortfolioRow(
                                    rs.getObject("id", UUID.class),
                                    rs.getString("name"),
                                    rs.getString("status"),
                                    rs.getObject("rating_id", UUID.class),
                                    rs.getString("state"),
                                    rs.getBigDecimal("total_score"),
                                    rs.getString("band"),
                                    calculatedAt == null ? null : calculatedAt.toInstant(),
                                    rs.getObject("order_count", Integer.class),
                                    rs.getObject("line_count", Integer.class));
                        },
                        PORTFOLIO_LIMIT + 1);
        if (rows.size() > PORTFOLIO_LIMIT) {
            throw new BusinessException("Обзор поддерживает до 10 000 поставщиков");
        }
        return rows;
    }
}
