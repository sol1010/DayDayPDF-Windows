using System.Globalization;
using System.IO;
using System.Net;
using System.Text;
using System.Text.Json;
using System.Windows;
using System.Windows.Media;
using System.Windows.Media.Imaging;

namespace PdfEditor.Preview;

internal static class SpreadsheetClipboard
{
    private static readonly string Cache=Path.Combine(Path.GetTempPath(),"anfyPDF-OfficeClipboard");
    private const string PackageFormat="anfyPDF.OfficeClipboardPackage.v1";

    internal static void Write(JsonElement selection)
    {
        string id=Guid.NewGuid().ToString("N");
        string folder=Path.Combine(Cache,id);
        try
        {
            var data=Prepare(selection,folder);
            if(Directory.Exists(folder)) data.SetData(PackageFormat,new MemoryStream(Encoding.ASCII.GetBytes(id),false),false);
            Clipboard.SetDataObject(data,true);
        }
        catch { DeletePackage(folder); throw; }
        CleanPreviousPackages(id);
    }

    internal static void CleanAtStartup()
    {
        if(!Directory.Exists(Cache)) return;
        try
        {
            var token=Clipboard.GetData(PackageFormat) as MemoryStream;
            CleanPreviousPackages(token?.Length==32 ? Encoding.ASCII.GetString(token.ToArray()) : null);
        }
        catch(System.Runtime.InteropServices.ExternalException) { }
    }

    private static void CleanPreviousPackages(string? keep)
    {
        if(!Directory.Exists(Cache)) return;
        try
        {
            foreach(string folder in Directory.EnumerateDirectories(Cache))
            {
                string name=Path.GetFileName(folder);
                if(name!=keep && Guid.TryParseExact(name,"N",out _)) DeletePackage(folder);
            }
        }
        catch(IOException) { }
        catch(UnauthorizedAccessException) { }
    }

    private static void DeletePackage(string folder)
    {
        try
        {
            if(!Directory.Exists(folder) || File.GetAttributes(folder).HasFlag(FileAttributes.ReparsePoint)) return;
            string assets=Path.Combine(folder,"selection.files");
            if(Directory.Exists(assets) && !File.GetAttributes(assets).HasFlag(FileAttributes.ReparsePoint))
            {
                foreach(string file in Directory.EnumerateFiles(assets)) File.Delete(file);
                Directory.Delete(assets);
            }
            File.Delete(Path.Combine(folder,"selection.htm"));
            Directory.Delete(folder);
        }
        catch(IOException) { }
        catch(UnauthorizedAccessException) { }
    }

    internal static DataObject Prepare(JsonElement selection,string folder)
    {
        var rows=selection.GetProperty("rows").EnumerateArray()
            .Select(row=>row.EnumerateArray().Select(cell=>cell.GetString()??"").ToArray()).ToArray();
        var layout=new SpreadsheetDrawingLayout(selection);
        byte[]? graphics=layout.Pictures.Length>0 ? layout.GraphicsPng() : null;
        string? path=null;
        if(layout.NeedsImageFiles)
        {
            layout.WriteImages(Path.Combine(folder,"selection.files"));
            path=Path.Combine(folder,"selection.htm");
        }

        string fragment=HtmlTable(rows,layout,graphics);
        const string prefix="<html xmlns:v='urn:schemas-microsoft-com:vml' xmlns:o='urn:schemas-microsoft-com:office:office' xmlns:x='urn:schemas-microsoft-com:office:excel' xmlns='http://www.w3.org/TR/REC-html40'><head><meta charset='utf-8'><meta name='ProgId' content='Excel.Sheet'>";
        string before=prefix+(path==null?"":"<link rel='File-List' href='selection.files/filelist.xml'>")+"</head><body><!--StartFragment-->";
        const string after="<!--EndFragment--></body></html>";
        string document=before+fragment+after;
        if(path!=null) File.WriteAllText(path,document,new UTF8Encoding(true));
        const string fields="Version:1.0\r\nStartHTML:{0:D10}\r\nEndHTML:{1:D10}\r\nStartFragment:{2:D10}\r\nEndFragment:{3:D10}\r\n";
        string source=path==null?"":"SourceURL:"+new Uri(path).AbsoluteUri+"\r\n";
        int start=Encoding.UTF8.GetByteCount(string.Format(CultureInfo.InvariantCulture,fields,0,0,0,0)+source);
        int begin=start+Encoding.UTF8.GetByteCount(before),end=begin+Encoding.UTF8.GetByteCount(fragment);
        string header=string.Format(CultureInfo.InvariantCulture,fields,start,end+after.Length,begin,end)+source;
        var data=new DataObject();
        data.SetData(DataFormats.Html,new MemoryStream(Encoding.UTF8.GetBytes(header+document+"\0")),false);
        if(rows.Length>0) data.SetData(DataFormats.UnicodeText,string.Join("\r\n",rows.Select(c=>string.Join("\t",c))),false);
        if(graphics!=null)
        {
            byte[] visual=selection.TryGetProperty("preview",out var preview) && preview.ValueKind==JsonValueKind.String
                ? SpreadsheetDrawingLayout.DecodePng(preview.GetString()) : graphics;
            data.SetData("PNG",new MemoryStream(visual,false),false);
            data.SetData(DataFormats.Dib,WhiteDib(visual),false);
        }
        return data;
    }

    private static string HtmlTable(string[][] rows,SpreadsheetDrawingLayout layout,byte[]? graphics)
    {
        var html=new StringBuilder("<table data-anfypdf-clipboard='objects'>");
        int leadCols=(int)Math.Ceiling(layout.TextInset.Width/600);
        int leadRows=(int)Math.Ceiling(layout.TextInset.Height/400);
        for(int i=0;i<leadCols;i++)
            html.Append(CultureInfo.InvariantCulture,$"<col style='width:{layout.TextInset.Width/leadCols:0.###}pt'>");
        for(int r=0;r<leadRows+Math.Max(1,rows.Length);r++)
        {
            if(r<leadRows) html.Append(CultureInfo.InvariantCulture,$"<tr style='height:{layout.TextInset.Height/leadRows:0.###}pt'>");
            else html.Append("<tr>");
            int row=r-leadRows;
            var cells=row>=0 && row<rows.Length?rows[row]:[];
            for(int c=0;c<leadCols+Math.Max(1,cells.Length);c++)
            {
                html.Append("<td x:str style='mso-number-format:\"\\@\"'>");
                if(r==0 && c==0)
                {
                    html.Append(layout.OfficeGroup());
                    if(graphics!=null)
                        html.Append(CultureInfo.InvariantCulture,$"<!--[if !mso]><!--><img alt='PDF 그림' width='{Math.Max(1,(int)Math.Round(layout.Bounds.Width*96/72))}' height='{Math.Max(1,(int)Math.Round(layout.Bounds.Height*96/72))}' src='data:image/png;base64,")
                            .Append(Convert.ToBase64String(graphics)).Append("'><!--<![endif]-->");
                }
                int col=c-leadCols;
                if(col>=0 && col<cells.Length) html.Append(WebUtility.HtmlEncode(cells[col]).Replace("\r\n","\n").Replace("\n","<br>"));
                html.Append("</td>");
            }
            html.Append("</tr>");
        }
        html.Append("</table>");
        return html.ToString();
    }

    private static MemoryStream WhiteDib(byte[] png)
    {
        var image=new FormatConvertedBitmap(SpreadsheetDrawingLayout.ReadBitmap(png),PixelFormats.Pbgra32,null,0);
        int w=image.PixelWidth,h=image.PixelHeight,stride=checked((w*3+3)&~3);
        var dib=new MemoryStream(checked(40+h*stride));
        using var writer=new BinaryWriter(dib,Encoding.UTF8,true);
        writer.Write(40);writer.Write(w);writer.Write(h);writer.Write((short)1);writer.Write((short)24);
        writer.Write(0);writer.Write(h*stride);writer.Write(3780);writer.Write(3780);writer.Write(0);writer.Write(0);
        var row=new byte[w*4];var opaque=new byte[stride];
        for(int y=h-1;y>=0;y--)
        {
            image.CopyPixels(new Int32Rect(0,y,w,1),row,row.Length,0);
            for(int x=0;x<w;x++)
            {
                int src=x*4,dst=x*3,white=255-row[src+3];
                opaque[dst]=(byte)(row[src]+white);opaque[dst+1]=(byte)(row[src+1]+white);opaque[dst+2]=(byte)(row[src+2]+white);
            }
            writer.Write(opaque);
        }
        dib.Position=0;
        return dib;
    }
}
