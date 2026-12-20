# Launch only the disposable checkout signer without network access.
import ctypes as c, os, sys
lib=c.CDLL("libseccomp.so.2")
lib.seccomp_init.restype=c.c_void_p
ctx=c.c_void_p(lib.seccomp_init(c.c_uint(0x7fff0000))) # allow by default
if not ctx: raise RuntimeError("seccomp init failed")
for call in (b"socket", b"connect"):
    nr=lib.seccomp_syscall_resolve_name(call)
    if nr<0 or lib.seccomp_rule_add(ctx,0x00050001,nr,0)!=0: raise RuntimeError("seccomp rule failed")
if lib.seccomp_load(ctx)!=0: raise RuntimeError("seccomp install failed")
os.execv(sys.argv[1],sys.argv[1:])
