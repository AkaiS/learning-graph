# Glossary

- **Prerequisite edge:** a directed relationship stored in `prerequisites`. "A is a prerequisite of B" means B cannot be understood without A. It is separate from `edges`, which hold relationships the user describes in their own words.
- **Outer fringe:** the nodes whose prerequisites are all mastered but which are not mastered themselves.
- **Understanding claim:** the user's own timestamped statement that they understand a node (`nodes.understanding_claimed_at`). Practice offers a node's first challenge only after a claim, and a failed challenge on that node clears it.
