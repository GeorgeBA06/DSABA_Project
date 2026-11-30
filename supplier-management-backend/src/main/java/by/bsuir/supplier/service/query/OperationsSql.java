package by.bsuir.supplier.service.query;

final class OperationsSql {
    private OperationsSql() {}

    // Same effective-document rules as FulfillmentLedger. Aggregate before joining
    // the approved segments so multiple inspections or returns cannot multiply quantities.
    static final String WORK =
            """
            with params as (
                select cast(? as uuid) supplier_id, cast(? as date) today,
                       cast(? as uuid) actor_id, cast(? as boolean) manager
            ), scoped_suppliers as (
                select s.id, s.name, s.status from suppliers s cross join params p
                where p.supplier_id is null or s.id = p.supplier_id
            ), scoped_orders as (
                select o.*, s.name supplier from purchase_orders o
                join scoped_suppliers s on s.id = o.supplier_id
            ), effective_deliveries as (
                select d.* from deliveries d join scoped_orders o on o.id = d.order_id
                where d.state = 'CONFIRMED' and not exists (
                    select 1 from deliveries next where next.supersedes_id = d.id and next.state = 'CONFIRMED'
                )
            ), effective_lines as (
                select dl.* from delivery_lines dl join effective_deliveries d on d.id = dl.delivery_id
            ), effective_acceptances as (
                select a.* from acceptance_documents a
                join effective_deliveries d on d.id = a.delivery_id
                where a.state = 'CONFIRMED' and not exists (
                    select 1 from acceptance_documents next
                    where next.supersedes_id = a.id and next.state = 'CONFIRMED'
                )
            ), inspections as (
                select al.* from acceptance_lines al
                join effective_acceptances a on a.id = al.acceptance_document_id
            ), inspected_quantity as (
                select delivery_line_id, sum(accepted_qty + quality_rejected_qty + other_rejected_qty) quantity
                from inspections group by delivery_line_id
            ), net_facts as (
                select d.order_id, v.segment_key, sum(a.accepted_qty) quantity
                from inspections a join delivery_lines dl on dl.id = a.delivery_line_id
                join deliveries d on d.id = dl.delivery_id
                join order_version_lines v on v.id = dl.order_version_line_id
                group by d.order_id, v.segment_key
                union all
                select r.order_id, v.segment_key, -sum(rl.quantity)
                from supplier_returns r join scoped_orders o on o.id = r.order_id
                join supplier_return_lines rl on rl.return_id = r.id
                join acceptance_lines a on a.id = rl.acceptance_line_id
                join delivery_lines dl on dl.id = a.delivery_line_id
                join order_version_lines v on v.id = dl.order_version_line_id
                where r.state = 'CONFIRMED' and not exists (
                    select 1 from supplier_returns next
                    where next.supersedes_id = r.id and next.state = 'CONFIRMED'
                )
                group by r.order_id, v.segment_key
            ), net_segments as (
                select order_id, segment_key, sum(quantity) quantity from net_facts
                group by order_id, segment_key
            ), decisions as (
                select q.id, 'STATUS_REQUEST' type, s.name title, s.name supplier,
                       q.requested_by_id author from supplier_status_requests q
                join scoped_suppliers s on s.id = q.supplier_id where q.state = 'PENDING'
                union all
                select c.id, 'CONTRACT', v.number, s.name, v.created_by_id from contract_versions v
                join contracts c on c.id = v.contract_id
                join scoped_suppliers s on s.id = c.supplier_id where v.state = 'PENDING'
                union all
                select o.id, 'ORDER', o.number, o.supplier, v.created_by_id from order_versions v
                join scoped_orders o on o.id = v.order_id where v.state = 'PENDING'
                union all
                select r.id, 'RETURN', o.number, o.supplier, r.created_by_id from supplier_returns r
                join scoped_orders o on o.id = r.order_id where r.state = 'PENDING'
                union all
                select c.id, 'CORRECTION', c.reason, null, c.created_by_id from fact_corrections c
                cross join params p
                where c.state = 'PENDING' and (p.supplier_id is null or exists (
                    select 1 from deliveries d join scoped_orders o on o.id = d.order_id
                    where d.correction_id = c.id
                    union all
                    select 1 from acceptance_documents a join deliveries d on d.id = a.delivery_id
                    join scoped_orders o on o.id = d.order_id where a.correction_id = c.id
                ))
                union all
                select a.id, 'ASSESSMENT', s.name, s.name, a.created_by_id from expert_assessments a
                join scoped_suppliers s on s.id = a.supplier_id where a.state = 'PENDING'
            ), work as (
                select 'SUPPLIERS' kind, s.id, cast(null as uuid) order_id, 'SUPPLIER' type,
                       s.name title, s.name supplier, s.status state, cast(null as date) due_on,
                       cast(null as numeric) remaining, cast(null as text) unit,
                       cast(null as integer) days_late, false can_decide, cast(null as uuid) parent_id
                from scoped_suppliers s where s.status = 'ACTIVE'
                union all
                select 'ORDERS', o.id, o.id, 'ORDER', o.number, o.supplier, o.state,
                       null, null, null, null, false, null from scoped_orders o
                union all
                select 'OVERDUE', v.id, o.id, 'ORDER', o.number || ' · ' || v.product_name_snapshot
                       || ' · ' || v.segment_key, o.supplier, o.state, v.execution_due_on,
                       v.quantity - coalesce(net.quantity, 0), v.unit_code_snapshot,
                       p.today - v.execution_due_on, false, null
                from scoped_orders o join order_version_lines v on v.order_version_id = o.current_approved_version_id
                left join net_segments net on net.order_id = o.id and net.segment_key = v.segment_key
                cross join params p
                where o.state in ('APPROVED', 'IN_PROGRESS') and v.execution_due_on < p.today
                  and v.quantity > coalesce(net.quantity, 0)
                union all
                select 'CLAIMS', c.id, null, 'CLAIM', c.number, s.name, c.state,
                       c.response_due_on, null, null, null, false, null from claims c
                join scoped_suppliers s on s.id = c.supplier_id where c.state in ('SENT', 'IN_RESOLUTION')
                union all
                select 'UNINSPECTED', d.id, o.id, 'DELIVERY', coalesce(nullif(d.external_number, ''), o.number),
                       o.supplier, d.state, null, null, null, null, false, null
                from effective_deliveries d join scoped_orders o on o.id = d.order_id
                where exists (
                    select 1 from effective_lines dl
                    left join inspected_quantity q on q.delivery_line_id = dl.id
                    where dl.delivery_id = d.id and dl.quantity > coalesce(q.quantity, 0)
                )
                union all
                select 'DELIVERIES', d.id, o.id, 'DELIVERY', coalesce(nullif(d.external_number, ''), o.number),
                       o.supplier, d.state, d.arrived_on, null, null, null, false, o.id
                from effective_deliveries d join scoped_orders o on o.id = d.order_id
                union all
                select 'ACCEPTANCES', a.id, o.id, 'ACCEPTANCE', o.number,
                       o.supplier, a.state, a.inspected_on, null, null, null, false, d.id
                from effective_acceptances a join effective_deliveries d on d.id = a.delivery_id
                join scoped_orders o on o.id = d.order_id
                union all
                select 'PENDING', d.id, null, d.type, d.title, d.supplier, 'PENDING',
                       null, null, null, null, p.manager and d.author <> p.actor_id, null
                from decisions d cross join params p
            )
            """;
}
