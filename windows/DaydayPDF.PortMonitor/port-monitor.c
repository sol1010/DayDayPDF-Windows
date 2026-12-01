#define UNICODE
#define _UNICODE
#include <windows.h>
#include <winspool.h>
#include <winsplp.h>
#include <string.h>

static WCHAR portName[] = L"DaydayPDF Port";
static WCHAR monitorName[] = L"DaydayPDF Port Monitor";
static WCHAR queueName[] = L"DaydayPDF";

typedef struct {
    HANDLE printer;
    DWORD job;
} PrintPort;

static BOOL fail(DWORD error) {
    SetLastError(error);
    return FALSE;
}

static BOOL WINAPI enumPorts(HANDLE monitor, LPWSTR server, DWORD level, LPBYTE buffer,
                             DWORD size, LPDWORD needed, LPDWORD count) {
    (void)monitor;
    (void)server;
    if (!needed || !count) return fail(ERROR_INVALID_PARAMETER);
    *needed = 0;
    *count = 0;
    if (level != 1 && level != 2) return fail(ERROR_INVALID_LEVEL);
    DWORD header = level == 1 ? sizeof(PORT_INFO_1W) : sizeof(PORT_INFO_2W);
    DWORD strings = sizeof(portName) + (level == 2 ? sizeof(monitorName) + sizeof(portName) : 0);
    *needed = header + strings;
    if (size < *needed) return fail(ERROR_INSUFFICIENT_BUFFER);
    if (!buffer) return fail(ERROR_INVALID_USER_BUFFER);

    LPWSTR name = (LPWSTR)(buffer + (size & ~1u) - strings);
    memcpy(name, portName, sizeof(portName));
    if (level == 1) {
        PORT_INFO_1W info = { .pName = name };
        memcpy(buffer, &info, sizeof(info));
    } else {
        LPWSTR label = name + ARRAYSIZE(portName);
        memcpy(label, monitorName, sizeof(monitorName));
        LPWSTR description = label + ARRAYSIZE(monitorName);
        memcpy(description, portName, sizeof(portName));
        PORT_INFO_2W info = { .pPortName = name, .pMonitorName = label, .pDescription = description,
                              .fPortType = PORT_TYPE_WRITE };
        memcpy(buffer, &info, sizeof(info));
    }
    *count = 1;
    return TRUE;
}

static BOOL WINAPI openPort(HANDLE monitor, LPWSTR name, PHANDLE result) {
    (void)monitor;
    if (!result) return fail(ERROR_INVALID_PARAMETER);
    *result = NULL;
    if (!name || lstrcmpiW(name, portName) != 0) return fail(ERROR_UNKNOWN_PORT);
    *result = HeapAlloc(GetProcessHeap(), HEAP_ZERO_MEMORY, sizeof(PrintPort));
    return *result ? TRUE : fail(ERROR_NOT_ENOUGH_MEMORY);
}

static BOOL WINAPI startDoc(HANDLE handle, LPWSTR printer, DWORD job, DWORD level, LPBYTE info) {
    PrintPort *port = handle;
    (void)level;
    (void)info;
    if (!port) return fail(ERROR_INVALID_HANDLE);
    if (!printer || !job || lstrcmpiW(printer, queueName) != 0) return fail(ERROR_INVALID_PRINTER_NAME);
    if (port->printer) return fail(ERROR_BUSY);
    if (!OpenPrinterW(queueName, &port->printer, NULL)) return FALSE;
    port->job = job;
    return TRUE;
}

static BOOL WINAPI writePort(HANDLE handle, LPBYTE data, DWORD size, LPDWORD written) {
    PrintPort *port = handle;
    if (!written) return fail(ERROR_INVALID_PARAMETER);
    *written = 0;
    if (!port || !port->printer) return fail(ERROR_INVALID_HANDLE);
    if (size && !data) return fail(ERROR_INVALID_PARAMETER);
    /* The receiver converts the retained EMF job. This stream is the driver's second copy. */
    *written = size;
    return TRUE;
}

static BOOL WINAPI readPort(HANDLE handle, LPBYTE data, DWORD size, LPDWORD read) {
    (void)handle; (void)data; (void)size;
    if (read) *read = 0;
    return fail(ERROR_NOT_SUPPORTED);
}

static BOOL WINAPI endDoc(HANDLE handle) {
    PrintPort *port = handle;
    if (!port || !port->printer) return fail(ERROR_INVALID_HANDLE);
    BOOL sent = SetJobW(port->printer, port->job, 0, NULL, JOB_CONTROL_SENT_TO_PRINTER);
    DWORD error = sent ? ERROR_SUCCESS : GetLastError();
    ClosePrinter(port->printer);
    port->printer = NULL;
    port->job = 0;
    if (sent || error == ERROR_INVALID_PARAMETER || error == ERROR_PRINT_CANCELLED) return TRUE;
    return fail(error);
}

static BOOL WINAPI closePort(HANDLE handle) {
    PrintPort *port = handle;
    if (!port) return fail(ERROR_INVALID_HANDLE);
    if (port->printer) ClosePrinter(port->printer);
    return HeapFree(GetProcessHeap(), 0, port);
}

static BOOL WINAPI openControl(HANDLE monitor, LPCWSTR object, ACCESS_MASK access, PHANDLE result) {
    (void)object; (void)access;
    if (!monitor || !result) return fail(ERROR_INVALID_PARAMETER);
    *result = monitor;
    return TRUE;
}

static DWORD WINAPI control(HANDLE handle, LPCWSTR command, PBYTE input, DWORD inputSize,
                            PBYTE output, DWORD outputSize, PDWORD needed) {
    (void)handle; (void)command; (void)input; (void)inputSize; (void)output; (void)outputSize;
    if (needed) *needed = 0;
    return ERROR_NOT_SUPPORTED;
}

static BOOL WINAPI closeControl(HANDLE handle) { return handle ? TRUE : fail(ERROR_INVALID_HANDLE); }

static void WINAPI shutdownMonitor(HANDLE monitor) {
    HeapFree(GetProcessHeap(), 0, monitor);
}

static MONITOR2 callbacks = {
    .cbSize = sizeof(MONITOR2),
    .pfnEnumPorts = enumPorts,
    .pfnOpenPort = openPort,
    .pfnStartDocPort = startDoc,
    .pfnWritePort = writePort,
    .pfnReadPort = readPort,
    .pfnEndDocPort = endDoc,
    .pfnClosePort = closePort,
    .pfnXcvOpenPort = openControl,
    .pfnXcvDataPort = control,
    .pfnXcvClosePort = closeControl,
    .pfnShutdown = shutdownMonitor
};

LPMONITOR2 WINAPI InitializePrintMonitor2(PMONITORINIT init, PHANDLE monitor) {
    if (!init || !monitor) { SetLastError(ERROR_INVALID_PARAMETER); return NULL; }
    *monitor = HeapAlloc(GetProcessHeap(), HEAP_ZERO_MEMORY, 1);
    if (!*monitor) { SetLastError(ERROR_NOT_ENOUGH_MEMORY); return NULL; }
    return &callbacks;
}
