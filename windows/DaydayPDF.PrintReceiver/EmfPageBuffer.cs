using System.Buffers;
using System.IO.MemoryMappedFiles;

namespace DaydayPDF.PrintReceiver;

internal static class EmfPageBuffer
{
    internal static Stream Create(int sizeHint)
    {
        if (sizeHint < 64 * 1024 * 1024) return new MemoryStream();
        string path = Path.Combine(Path.GetTempPath(), $"anfy-emf-{Guid.NewGuid():N}.tmp");
        return new FileStream(path, FileMode.CreateNew, FileAccess.ReadWrite, FileShare.None, 65536,
            FileOptions.DeleteOnClose);
    }

    internal static Stream Read(Stream source, int length, CancellationToken stop)
    {
        var page = Create(length);
        try
        {
            if (page is MemoryStream memory)
            {
                memory.SetLength(length);
                source.ReadExactly(memory.GetBuffer().AsSpan(0, length));
            }
            else
            {
                var block = ArrayPool<byte>.Shared.Rent(262144);
                try
                {
                    for (int left = length; left > 0;)
                    {
                        stop.ThrowIfCancellationRequested();
                        int count = Math.Min(left, block.Length);
                        source.ReadExactly(block, 0, count);
                        page.Write(block, 0, count);
                        left -= count;
                        ReceiverProgress.Advanced();
                    }
                }
                finally { ArrayPool<byte>.Shared.Return(block); }
            }
            page.Position = 0;
            return page;
        }
        catch { page.Dispose(); throw; }
    }

    internal static unsafe T WithBytes<T>(Stream source, Func<ReadOnlySpan<byte>, T> use)
    {
        if (source is MemoryStream memory && memory.TryGetBuffer(out var buffer)) return use(buffer.AsSpan());
        var file = (FileStream)source;
        file.Flush();
        using var map = MemoryMappedFile.CreateFromFile(file, null, 0, MemoryMappedFileAccess.Read,
            HandleInheritability.None, leaveOpen: true);
        using var view = map.CreateViewAccessor(0, file.Length, MemoryMappedFileAccess.Read);
        byte* data = null;
        view.SafeMemoryMappedViewHandle.AcquirePointer(ref data);
        try { return use(new ReadOnlySpan<byte>(data + view.PointerOffset, checked((int)file.Length))); }
        finally { view.SafeMemoryMappedViewHandle.ReleasePointer(); }
    }
}