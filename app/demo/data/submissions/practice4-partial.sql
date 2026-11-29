SELECT o.id AS order_id, c.name AS customer_name
FROM orders AS o
INNER JOIN customers AS c ON c.id = o.customer_id;
