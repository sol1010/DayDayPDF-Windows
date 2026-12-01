import ctypes as ct
from ctypes import wintypes as w
import pathlib
import sys

dll = ct.WinDLL(str(pathlib.Path(sys.argv[1]).resolve()), use_last_error=True)
fn = ct.WINFUNCTYPE
handle = w.HANDLE
ptr = ct.c_void_p
u32p = ct.POINTER(w.DWORD)
names = ('enum open openex start write read end close add addex configure delete '
         'data timeouts xopen xdata xclose shutdown').split()

class Monitor(ct.Structure):
    _fields_ = [('size', w.DWORD)] + [(name, ptr) for name in names]

class PortInfo(ct.Structure):
    _fields_ = [('name', w.LPWSTR), ('monitor', w.LPWSTR), ('description', w.LPWSTR),
                ('flags', w.DWORD), ('reserved', w.DWORD)]

dll.InitializePrintMonitor2.argtypes = [ptr, ct.POINTER(handle)]
dll.InitializePrintMonitor2.restype = ct.POINTER(Monitor)
context = handle()
info = ct.create_string_buffer(128)
callbacks = dll.InitializePrintMonitor2(info, ct.byref(context)).contents
enum = fn(w.BOOL, handle, w.LPWSTR, w.DWORD, ptr, w.DWORD, u32p, u32p)(callbacks.enum)
open_port = fn(w.BOOL, handle, w.LPWSTR, ct.POINTER(handle))(callbacks.open)
start = fn(w.BOOL, handle, w.LPWSTR, w.DWORD, w.DWORD, ptr)(callbacks.start)
write = fn(w.BOOL, handle, ptr, w.DWORD, u32p)(callbacks.write)
close = fn(w.BOOL, handle)(callbacks.close)
needed, count = w.DWORD(), w.DWORD()
for level in (1, 2):
    assert not enum(context, None, level, None, 0, ct.byref(needed), ct.byref(count))
    assert needed.value and count.value == 0
    for spare in (0, 512, 513):
        buf = ct.create_string_buffer(needed.value + spare)
        assert enum(context, None, level, buf, len(buf), ct.byref(needed), ct.byref(count))
        header = ct.sizeof(PortInfo) if level == 2 else ct.sizeof(ptr)
        ct.memset(ct.addressof(buf) + header, 0x55, spare & ~1)
        assert count.value == 1 and ct.cast(buf, ct.POINTER(w.LPWSTR))[0] == 'DaydayPDF Port'
        if level == 2:
            result = PortInfo.from_buffer(buf)
            assert result.monitor == 'DaydayPDF Port Monitor' and result.flags == 1
            assert result.description == 'DaydayPDF Port'
            pointers = (ptr * 3).from_buffer(buf)
            assert len(set(pointers)) == 3
assert not enum(context, None, 3, None, 0, ct.byref(needed), ct.byref(count))
port = handle()
assert not open_port(context, 'unrelated', ct.byref(port))
assert open_port(context, 'DaydayPDF Port', ct.byref(port))
assert not start(port, 'unrelated', 1, 1, None)
assert not start(port, 'DaydayPDF', 0, 1, None)
size = w.DWORD(42)
assert not write(port, None, 0, ct.byref(size)) and size.value == 0
assert close(port)
fn(None, handle)(callbacks.shutdown)(context)
print('One port, exact name, write-only contract, buffer sizes and job guards verified.')
