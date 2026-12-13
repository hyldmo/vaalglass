/* Included before every C file of the Wasm runtime. Wasm has no setjmp without the exception handling proposal,
   and the runtime must not reach a host filesystem or shell. */
#ifndef VAALGLASS_CONFIG_H
#define VAALGLASS_CONFIG_H

#define _GNU_SOURCE /* fopencookie */
#include <errno.h>
#include <stdio.h>
#include <stdlib.h>

#define VG_IMPORT(name) __attribute__((import_module("vaalglass"), import_name(name)))

/* string.format integers are 64-bit, as in LuaJIT. long is 32-bit on wasm32. */
#define LUA_USE_LONGLONG

/* Lua errors unwind through the host. try calls back into Wasm through the exported call function, and throw raises
   a host exception that try catches. luaD_rawrunprotected names its arguments f and ud. */
VG_IMPORT("try") int vg_try(void (*f)(void *, void *), void *L, void *ud);
VG_IMPORT("throw") _Noreturn void vg_throw(void);
#define luai_jmpbuf int
#define LUAI_THROW(L, c) vg_throw()
#define LUAI_TRY(L, c, a) \
	if (vg_try((void (*)(void *, void *))f, L, ud) && (c)->status == 0) (c)->status = -1;

/* Every file the Lua libraries open comes from the read-only bundle. */
FILE *vg_fopen(const char *name, const char *mode);
#define fopen vg_fopen
#define tmpfile() (errno = EROFS, (FILE *)NULL)
#define system(command) ((command) ? -1 : 0)
#define LUA_TMPNAMBUFSIZE 32
#define lua_tmpnam(buffer, error) \
	{ \
		(buffer)[0] = '\0'; \
		error = 1; \
	}

#endif
