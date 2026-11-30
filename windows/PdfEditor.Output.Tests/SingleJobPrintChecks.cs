using System.Globalization;
using System.IO;
using System.Printing;
using System.Text;
using PdfEditor.Preview;

internal static class SingleJobPrintChecks
{
    private const string Printer = "Microsoft Print to PDF";
    private static readonly TimeSpan Timeout = TimeSpan.FromSeconds(45);

    internal static void Run(string directory)
    {
        Directory.CreateDirectory(directory);
        string prefix = "DayDayPDF-QA-" + Guid.NewGuid().ToString("N");
        string path = Path.Combine(directory, prefix + ".pdf");
        using var server = new LocalPrintServer();
        using var queue = server.GetPrintQueue(Printer);
        var job = new PhysicalPrintJob(prefix, Printer, prefix, "single", "color", 3, 2, path);
        void Append(int logical, int width, int height, string color)
        {
            job.AppendAsync(Page(width, height, color), [new(1, 1, width, height)], logical)
                .WaitAsync(Timeout).GetAwaiter().GetResult();
        }
        try
        {
            Append(1, 612, 792, "1 0 0");
            int id = job.SpoolId;
            CheckQueue(queue, prefix, id);
            Append(2, 842, 595, "0 1 0");
            CheckQueue(queue, prefix, id);
            Append(3, 612, 792, "0 0 1");
            Append(4, 612, 792, "1 0 0");
            Append(5, 842, 595, "0 1 0");
            CheckQueue(queue, prefix, id);
            Append(6, 612, 792, "0 0 1");
            job.Finished.WaitAsync(Timeout).GetAwaiter().GetResult();
            if (!SpinWait.SpinUntil(() => File.Exists(path) && new FileInfo(path).Length > 0, Timeout))
                throw new IOException("No print output");
            Console.WriteLine($"Single Windows job {id} after pages 1, 2 and 5. Output: {path}");
        }
        finally { job.Cancel(); job.Finished.WaitAsync(Timeout).GetAwaiter().GetResult(); }

        foreach (bool invalid in new[] { false, true })
        {
            string name = prefix + (invalid ? "-invalid" : "-cancel");
            var attempt = new PhysicalPrintJob(name, Printer, name, "single", "color", 3, 1, Path.Combine(directory, name + ".pdf"));
            try
            {
                attempt.AppendAsync(Page(612, 792, "0 0 0"), [new(1, 1, 612, 792)], 1).WaitAsync(Timeout).GetAwaiter().GetResult();
                CheckQueue(queue, name, attempt.SpoolId);
                if (invalid)
                {
                    try
                    {
                        attempt.AppendAsync([1,2,3], [new(1,1,612,792)], 2).WaitAsync(Timeout).GetAwaiter().GetResult();
                        throw new Exception("Invalid packet accepted");
                    }
                    catch (InvalidDataException) { }
                }
            }
            finally { attempt.Cancel(); attempt.Finished.WaitAsync(Timeout).GetAwaiter().GetResult(); }
            if (!SpinWait.SpinUntil(() => { queue.Refresh(); using var jobs = queue.GetPrintJobInfoCollection(); return !jobs.Any(j => j.Name == name); }, Timeout))
                throw new Exception("Canceled job remained in the queue");
        }
        Console.WriteLine("Cancellation and an invalid later page cleared their own spool jobs.");
    }

    private static void CheckQueue(PrintQueue queue, string name, int id)
    {
        queue.Refresh();
        using var jobs = queue.GetPrintJobInfoCollection();
        var matches = jobs.Where(j => j.Name == name).Select(j => j.JobIdentifier).ToArray();
        if (id <= 0 || matches.Length != 1 || matches[0] != id) throw new Exception("Expected one live job with a stable ID.");
    }

    private static byte[] Page(int width, int height, string color)
    {
        string drawing = FormattableString.Invariant($"0 0 0 RG 2 w 18 18 {width-36} {height-36} re S\n{color} rg {width/2-20} {height/2-20} 40 40 re f\n");
        string[] objects = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            $"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {width} {height}] /Resources << >> /Contents 4 0 R /Annots [5 0 R 6 0 R] >>",
            $"<< /Length {drawing.Length} >>\nstream\n{drawing}endstream",
            "<< /Type /Annot /Subtype /Stamp /Rect [40 40 60 60] /F 4 /AP << /N 7 0 R >> >>",
            "<< /Type /Annot /Subtype /Stamp /Rect [80 40 100 60] /F 2 /AP << /N 7 0 R >> >>",
            "<< /Type /XObject /Subtype /Form /BBox [0 0 20 20] /Resources << >> /Length 24 >>\nstream\n1 0 1 rg 0 0 20 20 re f\nendstream"];
        var pdf = new StringBuilder("%PDF-1.4\n");
        var offsets = new List<int>();
        for (int i = 0; i < objects.Length; i++) { offsets.Add(pdf.Length); pdf.Append($"{i+1} 0 obj\n{objects[i]}\nendobj\n"); }
        int xref = pdf.Length;
        pdf.Append($"xref\n0 {objects.Length+1}\n0000000000 65535 f \n");
        foreach (int offset in offsets) pdf.Append(offset.ToString("D10", CultureInfo.InvariantCulture)).Append(" 00000 n \n");
        pdf.Append($"trailer\n<< /Root 1 0 R /Size {objects.Length+1} >>\nstartxref\n{xref}\n%%EOF\n");
        return Encoding.ASCII.GetBytes(pdf.ToString());
    }
}
