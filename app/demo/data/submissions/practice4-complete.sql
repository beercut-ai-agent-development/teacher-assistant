SELECT o.id AS order_id, c.name AS customer_name
FROM orders AS o
INNER JOIN customers AS c ON c.id = o.customer_id;

SELECT c.id AS customer_id, c.name AS customer_name, o.id AS order_id
FROM customers AS c
LEFT JOIN orders AS o ON o.customer_id = c.id;

-- INNER JOIN возвращает строки только для заказов с найденным клиентом.
-- LEFT JOIN сохраняет всех клиентов. Для каждого клиента без заказов
-- он добавляет одну строку, в которой order_id равен NULL.
