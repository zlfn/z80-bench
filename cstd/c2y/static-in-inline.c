/* Allow calling static inline within extern inline */

/* An inline definition of a function with external linkage may now use names
 * with internal linkage, so all of this is valid. */

static int counter;

static inline void bump(void)
{
	counter++;
}

inline int step(void)
{
	bump();
	return counter;
}
