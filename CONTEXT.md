# Glossary

- **Prerequisite edge:** a directed relationship stored in `prerequisites`. "A is a prerequisite of B" means B cannot be understood without A. It is separate from `edges`, which hold relationships the user describes in their own words.
- **Outer fringe:** the nodes whose prerequisites are all mastered but which are not mastered themselves.
- **Understanding claim:** the user's own timestamped statement that they understand a node (`nodes.understanding_claimed_at`). Practice offers a node's first challenge only after a claim, and a failed challenge on that node clears it.
- **Domain:** a center node and its member nodes (`domains`, `domain_members`). The graph, To do and Practice can be narrowed to one domain, and find prerequisites compares only nodes that share a domain. A node can belong to several domains.
- **Series:** the subjects an article's "Part of a series on" sidebars link to, such as Classical mechanics for Work (physics). Making a node a domain center adds every node whose article's series include the center.
- **Boundary node:** a domain member whose article has series but none of them is the domain's center. It is the member that joins the domain to another subject.
