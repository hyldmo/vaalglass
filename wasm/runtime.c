/* Vaalglass PoB2 runtime for Wasm: Lua 5.2 with the LuaJIT libraries PoB2 uses, files from a read-only bundle and
   the reference engine's calc.lua as the entry point. The host provides only bundle reads and error unwinding. */
#include <stdint.h>
#include <string.h>
#include "lauxlib.h"
#include "lua.h"
#include "lualib.h"

VG_IMPORT("file") int vg_file(const char *key, size_t length, char *destination);
VG_IMPORT("error") void vg_error(const char *message, size_t length);
extern int luaopen_utf8(lua_State *L);

__attribute__((export_name("call"))) void vg_call(void (*f)(void *, void *), void *L, void *ud) { f(L, ud); }

/* Bundle files. Names resolve against src, the reference engine's working directory. An absolute name starts at the
   bundle root. Returns the key length, or 0 for a name that leaves the bundle. */
static size_t resolve(const char *name, char *key, size_t size) {
	size_t length = 0;
	if (*name != '/') {
		memcpy(key, "src", 3);
		length = 3;
	}
	while (*name) {
		while (*name == '/') name++;
		const char *end = name;
		while (*end && *end != '/') end++;
		size_t part = (size_t)(end - name);
		if (part == 2 && name[0] == '.' && name[1] == '.') {
			if (!length) return 0;
			while (length && key[length - 1] != '/') length--;
			if (length) length--;
		} else if (part && !(part == 1 && name[0] == '.')) {
			if (length + part + 2 > size) return 0;
			if (length) key[length++] = '/';
			memcpy(key + length, name, part);
			length += part;
		}
		name = end;
	}
	key[length] = '\0';
	return length;
}

typedef struct {
	char *data;
	size_t size, position;
} Asset;

static ssize_t asset_read(void *cookie, char *buffer, size_t size) {
	Asset *asset = cookie;
	size_t count = asset->size - asset->position;
	if (count > size) count = size;
	memcpy(buffer, asset->data + asset->position, count);
	asset->position += count;
	return (ssize_t)count;
}

static int asset_seek(void *cookie, off_t *offset, int whence) {
	Asset *asset = cookie;
	off_t position = *offset + (whence == SEEK_CUR ? (off_t)asset->position : whence == SEEK_END ? (off_t)asset->size : 0);
	if (position < 0 || position > (off_t)asset->size) {
		errno = EINVAL;
		return -1;
	}
	asset->position = (size_t)position;
	*offset = position;
	return 0;
}

static int asset_close(void *cookie) {
	free(((Asset *)cookie)->data);
	free(cookie);
	return 0;
}

FILE *vg_fopen(const char *name, const char *mode) {
	char key[1024];
	if (strpbrk(mode, "wa+")) {
		errno = EROFS;
		return NULL;
	}
	size_t length = resolve(name, key, sizeof key);
	int size = length ? vg_file(key, length, NULL) : -1;
	if (size < 0) {
		errno = ENOENT;
		return NULL;
	}
	Asset *asset = malloc(sizeof *asset);
	char *data = malloc(size ? (size_t)size : 1);
	if (!asset || !data) {
		free(asset);
		free(data);
		errno = ENOMEM;
		return NULL;
	}
	vg_file(key, length, data);
	*asset = (Asset){data, (size_t)size, 0};
	FILE *file = fopencookie(asset, "r", (cookie_io_functions_t){asset_read, NULL, asset_seek, asset_close});
	if (!file) asset_close(asset);
	return file;
}

/* LuaJIT's bit library with its results: signed 32-bit numbers, arguments taken modulo 2^32. */
static uint32_t bit_argument(lua_State *L, int index) {
	union {
		lua_Number number;
		uint64_t bits;
	} value;
	value.number = luaL_checknumber(L, index) + 6755399441055744.0; /* 2^52 + 2^51, as LuaJIT's tobit */
	return (uint32_t)value.bits;
}

static int bit_result(lua_State *L, uint32_t bits) {
	lua_pushnumber(L, (lua_Number)(int32_t)bits);
	return 1;
}

static int bit_tobit(lua_State *L) { return bit_result(L, bit_argument(L, 1)); }
static int bit_bnot(lua_State *L) { return bit_result(L, ~bit_argument(L, 1)); }
static int bit_lshift(lua_State *L) { return bit_result(L, bit_argument(L, 1) << (bit_argument(L, 2) & 31)); }
static int bit_rshift(lua_State *L) { return bit_result(L, bit_argument(L, 1) >> (bit_argument(L, 2) & 31)); }
static int bit_arshift(lua_State *L) {
	return bit_result(L, (uint32_t)((int32_t)bit_argument(L, 1) >> (bit_argument(L, 2) & 31)));
}

static int bit_rol(lua_State *L) {
	uint32_t bits = bit_argument(L, 1), count = bit_argument(L, 2) & 31;
	return bit_result(L, (bits << count) | (bits >> ((32 - count) & 31)));
}

static int bit_ror(lua_State *L) {
	uint32_t bits = bit_argument(L, 1), count = bit_argument(L, 2) & 31;
	return bit_result(L, (bits >> count) | (bits << ((32 - count) & 31)));
}

static int bit_bswap(lua_State *L) {
	uint32_t bits = bit_argument(L, 1);
	return bit_result(L, (bits >> 24) | ((bits >> 8) & 0xff00) | ((bits & 0xff00) << 8) | (bits << 24));
}

#define BIT_FOLD(name, operator) \
	static int bit_##name(lua_State *L) { \
		uint32_t bits = bit_argument(L, 1); \
		for (int index = lua_gettop(L); index > 1; index--) bits operator bit_argument(L, index); \
		return bit_result(L, bits); \
	}
BIT_FOLD(band, &=)
BIT_FOLD(bor, |=)
BIT_FOLD(bxor, ^=)

static int bit_tohex(lua_State *L) {
	uint32_t bits = bit_argument(L, 1);
	int32_t count = lua_isnone(L, 2) ? 8 : (int32_t)bit_argument(L, 2);
	const char *digits = "0123456789abcdef";
	char buffer[8];
	if (count < 0) {
		count = -count;
		digits = "0123456789ABCDEF";
	}
	if (count > 8) count = 8;
	for (int index = count - 1; index >= 0; index--, bits >>= 4) buffer[index] = digits[bits & 15];
	lua_pushlstring(L, buffer, (size_t)count);
	return 1;
}

static int open_bit(lua_State *L) {
	static const luaL_Reg functions[] = {
		{"tobit", bit_tobit}, {"bnot", bit_bnot}, {"band", bit_band}, {"bor", bit_bor},
		{"bxor", bit_bxor}, {"lshift", bit_lshift}, {"rshift", bit_rshift}, {"arshift", bit_arshift},
		{"rol", bit_rol}, {"ror", bit_ror}, {"bswap", bit_bswap}, {"tohex", bit_tohex},
		{NULL, NULL},
	};
	luaL_newlib(L, functions);
	return 1;
}

/* PoB2 tunes the JIT at start-up. An interpreter has nothing to tune. */
static int jit_ignore(lua_State *L) {
	(void)L;
	return 0;
}

static int open_jit(lua_State *L) {
	static const luaL_Reg functions[] = {{"on", jit_ignore}, {"off", jit_ignore}, {NULL, NULL}};
	luaL_newlib(L, functions);
	lua_createtable(L, 0, 1);
	lua_pushcfunction(L, jit_ignore);
	lua_setfield(L, -2, "start");
	lua_setfield(L, -2, "opt");
	return 1;
}

/* Runs calc.lua as `luajit calc.lua` does in the reference engine: the job arrives on stdin, the result leaves on
   stdout and os.exit ends the run with calc.lua's exit code. Returns 1 when Lua stops on an error instead. */
__attribute__((export_name("run"))) int vg_run(void) {
	lua_State *L = luaL_newstate();
	if (!L) return 1;
	luaL_openlibs(L);
	luaL_requiref(L, "bit", open_bit, 1);
	luaL_requiref(L, "jit", open_jit, 1);
	luaL_requiref(L, "lua-utf8", luaopen_utf8, 0);
	lua_pop(L, 3);
	lua_getglobal(L, "package");
	lua_pushliteral(L, "?.lua;../runtime/lua/?.lua;../runtime/lua/?/init.lua");
	lua_setfield(L, -2, "path");
	lua_pushliteral(L, "");
	lua_setfield(L, -2, "cpath");
	lua_pop(L, 1);
	lua_createtable(L, 0, 1);
	lua_pushliteral(L, "calc.lua");
	lua_rawseti(L, -2, 0);
	lua_setglobal(L, "arg");
	if (luaL_loadfile(L, "/bridge/calc.lua") == LUA_OK && lua_pcall(L, 0, 0, 0) == LUA_OK) return 0;
	size_t length = 0;
	const char *message = lua_tolstring(L, -1, &length);
	if (message) vg_error(message, length);
	return 1;
}
