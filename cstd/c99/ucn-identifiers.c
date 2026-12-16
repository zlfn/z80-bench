/* Universal-character-names in identifiers */

/* Spelled out, as whether the source may have the letter itself is
 * implementation-defined. */

int probe(void)
{
	int caf\u00e9 = 3;

	return caf\u00e9 + 1 == 4;
}
